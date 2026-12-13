// Paste your Firebase web app config here (Firebase console > Project settings > Your apps).
// These values are NOT secret: access is protected by database.rules.json.
export const firebaseConfig = {
  apiKey: "AIzaSyCTC18wBJKD6uIFsVlpiXMKaALXAhr95Ok",
  authDomain: "team-retro-16803.firebaseapp.com",
  databaseURL: "https://team-retro-16803-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "team-retro-16803",
  appId: "1:208981978499:web:f5fa27217d3e614ea9dab6"
};

// Boards older than this are deleted automatically by whoever opens the app next.
// Keep in sync with the millisecond value in database.rules.json (3 days = 259200000).
export const RETENTION_DAYS = 3;
