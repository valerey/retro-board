# Retro Board

Bacheca di retrospettiva in HTML + JavaScript puri (nessuna build), con Firebase come backend gratuito e GitHub Pages come hosting.

- Fasi guidate dal facilitatore: Write → Group → Vote → Discuss
- Le carte altrui restano nascoste finché il facilitatore non passa alla fase successiva
- Raggruppamento con drag & drop, 3 voti a testa, action item senza nomi
- Nessun export: le bacheche si cancellano da sole dopo 3 giorni (o subito, con "Delete board")
- Interfaccia in inglese

## Setup (una volta sola, ~10 minuti)

1. **Firebase**: crea un progetto su https://console.firebase.google.com (il piano Spark è gratuito).
2. **Authentication** → Sign-in method → abilita **Anonymous**.
3. **Realtime Database** → Create database → scegli la regione europea (es. `europe-west1`) → avvia in modalità *locked*.
4. **Realtime Database → Rules**: incolla il contenuto di `database.rules.json` e pubblica.
5. **Project settings → Your apps → Web app (</>)**: copia la config e incollala in `firebase-config.js`
   (apiKey, authDomain, databaseURL, projectId, appId). Non sono segreti: la protezione sono le regole del punto 4.
6. (Consigliato) In Google Cloud Console → API & Services → Credentials, limita l'API key al dominio
   `https://<utente>.github.io/*`.
7. **GitHub**: carica il repo, poi Settings → Pages → Source: **GitHub Actions**. Il workflow in `.github/workflows/pages.yml`
   pubblica a ogni push su `main`.
8. In Firebase → Authentication → Settings → **Authorized domains** aggiungi `<utente>.github.io`.

## Come funziona la pulizia

Firebase Realtime Database non ha una scadenza automatica. Ogni volta che qualcuno apre l'app, questa cancella le bacheche
più vecchie di `RETENTION_DAYS` (`firebase-config.js`). Se cambi i giorni, aggiorna anche `259200000` (ms) in `database.rules.json`
(3 giorni = 259200000, 7 giorni = 604800000).

## Limiti da conoscere

- **Anonimato**: nell'interfaccia le carte non mostrano l'autore, ma nel database ogni carta conserva l'id anonimo di chi
  l'ha scritta (serve per permettergli di cancellarla). Chi ha accesso alla console Firebase potrebbe quindi risalire
  a "stessa persona = stesse carte", non a chi sia. Nessun nome o email viene salvato.
- **Carte nascoste nella fase Write**: sono nascoste dall'interfaccia, non cifrate; un utente tecnico potrebbe leggerle dal database.
- **Rete aziendale**: Firebase usa WebSocket (con ripiego su long polling). Se l'azienda blocca `*.firebaseio.com`
  o `*.googleapis.com`, l'app non si connette. Provala dalla rete aziendale prima di fidarti.
- Chiunque abbia il link di una bacheca può entrare: non condividerlo fuori dal team.

## Provarla in locale

```bash
python3 -m http.server 8000   # poi apri http://localhost:8000
```

(Aggiungi `localhost` ai domini autorizzati in Firebase Authentication.)
