/*
  Firebase setup:
  1) Create a Firebase project at https://console.firebase.google.com/
  2) Add a Web App and paste its config below.
  3) Enable Realtime Database and Authentication > Sign-in method > Anonymous.
  4) Publish the database rules included in README.txt.
*/
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-auth.js";
import { getDatabase, ref, onValue, runTransaction, set } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-database.js";

const firebaseConfig = {
  apiKey: "PASTE_YOUR_API_KEY",
  authDomain: "PASTE_YOUR_PROJECT_ID.firebaseapp.com",
  databaseURL: "https://PASTE_YOUR_DATABASE_NAME-default-rtdb.firebaseio.com",
  projectId: "PASTE_YOUR_PROJECT_ID",
  appId: "PASTE_YOUR_APP_ID"
};

const $ = id => document.getElementById(id);
const statusEl = $("connectionStatus");
const optionsContainer = $("optionsContainer");
const createForm = $("createPollForm");
const voteForm = $("voteForm");
let currentPoll = null;
let chart = null;
let showUsers = false;
let database, pollRef, userId;

function setStatus(message, online = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle("online", online);
}

function escapeText(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function renderPoll(poll) {
  currentPoll = poll;
  const hasPoll = !!(poll && poll.question && poll.options);
  $("emptyState").hidden = hasPoll;
  $("pollArea").hidden = !hasPoll;

  if (!hasPoll) {
    if (chart) { chart.destroy(); chart = null; }
    $("totalVotes").textContent = "Ընդհանուր քվեներ՝ 0";
    $("pollOptions").replaceChildren();
    $("userVotes").textContent = "Դեռ քվեարկողներ չկան։";
    return;
  }

  // Պահպանում ենք ընտրությունը, որ live թարմացման ժամանակ չկորչի
  const previouslySelected = document.querySelector('#pollOptions input[name="option"]:checked')?.value;

  $("pollQuestionDisplay").textContent = poll.question;
  const optionKeys = Object.keys(poll.options);
  const labels = optionKeys.map(key => poll.options[key].text);
  const counts = optionKeys.map(key => Number(poll.options[key].count || 0));

  $("pollOptions").innerHTML = optionKeys.map(key => {
    const checked = key === previouslySelected ? "checked" : "";
    return `<label><input type="radio" name="option" value="${escapeText(key)}" ${checked} required> ${escapeText(poll.options[key].text)}</label>`;
  }).join("");

  const votes = poll.users ? Object.values(poll.users) : [];
  $("totalVotes").textContent = `Ընդհանուր քվեներ՝ ${counts.reduce((a, b) => a + b, 0)}`;

  if (chart) chart.destroy();
  chart = new Chart($("pollChart"), {
    type: "bar",
    data: {
      labels: labels,
      datasets: [{
        label: "Քվեներ",
        data: counts,
        backgroundColor: ["#6688ff", "#a477ff", "#36c9ad", "#f2b45e", "#f0789c", "#38bdf8", "#fb7185", "#4ade80"],
        borderRadius: 8
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }
    }
  });

  const usersDiv = $("userVotes");
  usersDiv.innerHTML = votes.length
    ? votes.map(v => `<p>${escapeText(v.username)} — ${escapeText(v.chosen)}</p>`).join("")
    : "Դեռ քվեարկողներ չկան։";
  usersDiv.hidden = !showUsers;
  $("toggleUserVotes").textContent = showUsers ? "Թաքցնել" : "Ցույց տալ";
}

$("addOption").addEventListener("click", () => {
  const count = optionsContainer.querySelectorAll("input").length + 1;
  if (count > 8) return alert("Առավելագույնը 8 տարբերակ կարող ես ավելացնել։");
  const input = document.createElement("input");
  input.type = "text";
  input.name = "option";
  input.maxLength = 80;
  input.placeholder = `Տարբերակ ${count}`;
  input.required = true;
  optionsContainer.append(input);
});

createForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!pollRef) return alert("Սպասիր՝ կապը հաստատվի։");
  const question = $("pollQuestion").value.trim();
  const inputs = [...optionsContainer.querySelectorAll("input")];
  const options = inputs.map(i => i.value.trim());

  if (!question || options.length < 2 || options.some(v => !v) || new Set(options).size !== options.length) {
    return alert("Լրացրու հարցը և բոլոր տարբերակները։ Տարբերակները պետք է տարբեր լինեն։");
  }

  // Անվտանգ key-եր Firebase-ի համար (C#, Node.js և նմանատիպ տեքստերն էլ կաշխատեն)
  const optionsObj = {};
  options.forEach((text, i) => {
    optionsObj[`opt_${i}`] = { text, count: 0 };
  });

  try {
    await set(pollRef, { question, options: optionsObj, users: {}, createdAt: Date.now() });
    createForm.reset();
    optionsContainer.innerHTML =
      '<input type="text" name="option" maxlength="80" placeholder="Տարբերակ 1" required>' +
      '<input type="text" name="option" maxlength="80" placeholder="Տարբերակ 2" required>';
  } catch (error) {
    alert("Չհաջողվեց ստեղծել հարցումը։ Ստուգիր Firebase կարգավորումները։");
    console.error(error);
  }
});

voteForm.addEventListener("submit", async event => {
  event.preventDefault();
  const username = $("usernameInput").value.trim();
  const selected = document.querySelector('#pollOptions input[name="option"]:checked');
  if (!username || !selected) return alert("Գրիր անունդ և ընտրիր տարբերակ։");
  if (!currentPoll || !pollRef || !userId) return alert("Հարցումը դեռ պատրաստ չէ։");

  const optionKey = selected.value;
  try {
    const result = await runTransaction(pollRef, poll => {
      if (!poll || !poll.options || !Object.hasOwn(poll.options, optionKey)) return;
      poll.users = poll.users || {};
      if (poll.users[userId]) return;
      poll.users[userId] = { username, chosen: poll.options[optionKey].text };
      poll.options[optionKey].count = Number(poll.options[optionKey].count || 0) + 1;
      return poll;
    });
    if (!result.committed) alert("Դու արդեն քվեարկել ես կամ հարցումն այլևս հասանելի չէ։");
  } catch (error) {
    alert("Քվեարկությունը չհաջողվեց։");
    console.error(error);
  }
});

$("toggleUserVotes").addEventListener("click", () => {
  showUsers = !showUsers;
  renderPoll(currentPoll);
});

$("clearVotesBtn").addEventListener("click", async () => {
  if (!currentPoll || !confirm("Մաքրե՞լ այս հարցման բոլոր քվեները։")) return;
  try {
    await runTransaction(pollRef, poll => {
      if (!poll || !poll.options) return;
      Object.keys(poll.options).forEach(key => poll.options[key].count = 0);
      poll.users = {};
      return poll;
    });
  } catch (error) {
    alert("Չհաջողվեց մաքրել քվեները։");
    console.error(error);
  }
});

async function start() {
  try {
    if (firebaseConfig.apiKey.startsWith("PASTE_")) {
      setStatus("Պետք է լրացնել Firebase կարգավորումները");
      return;
    }
    const app = initializeApp(firebaseConfig);
    const auth = getAuth(app);
    const credential = await signInAnonymously(auth);
    userId = credential.user.uid;
    database = getDatabase(app);
    pollRef = ref(database, "polling/currentPoll");
    onValue(pollRef, snapshot => {
      renderPoll(snapshot.val());
      setStatus("Միացված է • ուղիղ թարմացում", true);
    }, error => {
      setStatus("Տվյալների բազայի հասանելիության խնդիր");
      console.error(error);
    });
  } catch (error) {
    setStatus("Միացումը չհաջողվեց");
    console.error(error);
  }
}
start();