# Retro Board

Bacheca di retrospettiva in HTML + JavaScript puri (nessuna build), con Firebase come backend gratuito e GitHub Pages come hosting.

- Fasi guidate dal facilitatore: Check-in (mezza torta, con i nomi; scale Mood, Weather, Energy, Workload scelte alla creazione) → Write → Share → Group → Vote → Results → Plan actions → Recap
- Le carte altrui restano nascoste finché il facilitatore non passa alla fase successiva
- In Share ognuno legge le proprie carte: il facilitatore sceglie chi sta leggendo e le sue carte si evidenziano sugli schermi di tutti; "Next" passa alla persona successiva e segna con ✓ chi ha già letto
- Ogni carta mostra il nome di chi l'ha scritta (dalla fase Share in poi); i voti restano anonimi
- Ogni colonna ha un colore, che la carta mantiene anche quando è raggruppata sotto un'altra colonna
- Raggruppamento con drag & drop, voti sui gruppi (anche più di uno sullo stesso), action item senza nomi
- In Results si vedono tutti gli argomenti insieme, ordinati per voti, con una barra per i voti; il facilitatore può cliccarne uno per iniziare la discussione da lì
- In Plan actions (prima "Discuss") la bacheca sparisce: si vede un gruppo alla volta, dal più votato, e il facilitatore passa al successivo
- Alla creazione il facilitatore sceglie i minuti per scrivere e i voti a testa; il timer parte quando lo avvia lui e alla scadenza non cambia fase da solo
- Il facilitatore può dare un nome a un gruppo mentre si raggruppa e cambiarlo durante la discussione
- Ogni action item appartiene al topic in cui è scritto; a fine discussione il recap li mostra tutti, divisi per topic; il facilitatore può scaricarlo in Markdown (azioni, gruppi, voti, carte con nome)
- Le bacheche si cancellano da sole dopo 3 giorni (o subito, con "Delete board") e spariscono dalle recenti
- Tema chiaro e scuro: segue il sistema, con un pulsante per cambiarlo
- Password facoltativa per bacheca: chi entra ha bisogno di link e password
- Durante la scrittura ogni colonna ha una breve spiegazione di cosa metterci
- Durante la scrittura ognuno può modificare o cancellare le proprie carte
- In Group si possono evidenziare le carte di una persona (filtro per autore, ognuno sul proprio schermo), utile mentre racconta cosa ha scritto
- In alto si vedono le iniziali di chi è entrato nella bacheca: pallino verde se è online, sbiadito se è uscito
- In Vote si vede quanti voti ha usato ciascuno di quelli entrati, anche chi non ha ancora votato (non dove): chi ha finito è segnato con ✓
- La bacheca usa tutta la larghezza dello schermo e le carte sono compatte (nome dell'autore e voti in alto a destra della carta): nelle colonne larghe si dispongono su due o più file affiancate
- Interfaccia in inglese

## Setup (una volta sola, ~10 minuti)

1. **Firebase**: crea un progetto su https://console.firebase.google.com (il piano Spark è gratuito).
2. **Authentication** → Sign-in method → abilita **Anonymous**.
3. **Realtime Database** → Create database → scegli la regione europea (es. `europe-west1`) → avvia in modalità *locked*.
4. **Realtime Database → Rules**: incolla il contenuto di `database.rules.json` e pubblica (anche dopo ogni aggiornamento del file).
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

- **Nomi sulle carte**: al primo ingresso in una bacheca ognuno scrive il proprio nome, che resta salvato nel browser
  e viene copiato su ogni carta che scrive (modificabile dal pulsante "You: ..."). Il nome è dichiarato, non verificato:
  nessun login, quindi chiunque può scrivere un nome qualsiasi. Le carte create prima di questa versione appaiono come
  "Anonymous". I voti restano anonimi nell'interfaccia; nel database ogni voto conserva l'id anonimo di chi l'ha dato.
- **Carte nascoste nella fase Write**: sono nascoste dall'interfaccia, non cifrate; un utente tecnico potrebbe leggerle dal database.
- **Rete aziendale**: Firebase usa WebSocket (con ripiego su long polling). Se l'azienda blocca `*.firebaseio.com`
  o `*.googleapis.com`, l'app non si connette. Provala dalla rete aziendale prima di fidarti.
- **Accesso**: senza password, chiunque abbia il link di una bacheca può entrare. Con la password servono entrambi:
  la posizione della bacheca nel database si ricava da link e password insieme. Chi ha il link può però tentare password
  una dopo l'altra (non c'è un blocco dopo N errori), quindi sceglila non banale e mandala separata dal link. Non si può
  cambiare né recuperare, non cifra i dati, e il browser ricorda l'accesso fatto.
- L'elenco delle bacheche nel database si può leggere solo per quelle scadute (serve alla pulizia).

## Provarla in locale

```bash
python3 -m http.server 8000   # poi apri http://localhost:8000
```

(Aggiungi `localhost` ai domini autorizzati in Firebase Authentication.)
