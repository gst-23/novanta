# Novanta 2.0 — PitchAPI (gratuita)

**Serie A · UEFA Champions League · Coppa Italia (da confermare nel catalogo API)**

Questa versione sostituisce SportAPI con **PitchAPI**. L'interfaccia mantiene lo stile nero minimal e aggiunge, per ogni partita, schede dedicate a eventi, statistiche, formazioni, mappa dei tiri, analisi avanzate, heatmap e statistiche dei giocatori. Il provider dichiara piano gratuito con accesso a tutti gli endpoint, senza plafond giornaliero ordinario; esiste un limite fair-use e **un limite specifico di 60 chiamate/minuto per la rotta live** (l'app usa circa un controllo ogni 5 minuti per i match seguiti).

## Stato effettivo

- I file **sono stati sviluppati**, ma non ancora caricati sui tuoi account: nessun server esterno è stato configurato e nessuna notifica reale viene inviata dallo ZIP.
- Il codice è stato validato sintatticamente e il backend è stato provato con risposte API **simulate per il test**, non con una tua chiave PitchAPI. Non dichiariamo quindi verificati risultati effettivi, live, invio OneSignal o rendering su un iPhone reale.
- **Non vengono mostrati risultati inventati.** Prima della configurazione troverai un messaggio chiaro; in caso di assenza di risultati, l'app mostrerà uno stato vuoto.
- Gli endpoint esistono nella documentazione ufficiale, ma la copertura reale per stagione e competizione può variare. **Coppa Italia non è confermata**: il backend consulta `/v1/leagues` e la schermata evidenzia se manca. Il filtro rimane visibile per poterla aggiungere senza rifare l'interfaccia.
- Tutto è eseguibile via **browser**, senza installare programmi sul computer.

## A — Collegare i risultati veri

### 1) Richiedi la chiave gratuita PitchAPI

Apri <https://pitchapi.dev/get-api-key> (oppure <https://pitchapi.dev/>), segui la registrazione e ottieni la chiave `pk_live_...` nella dashboard. Non condividere mai la chiave in chat e non caricarla su GitHub.

La chiamata usata dal backend è `https://api.pitchapi.dev/v1/date/AAAA-MM-GG?status=all` con intestazione `X-API-KEY`. `status=all` è **essenziale**: senza quel parametro PitchAPI restituisce per impostazione predefinita soltanto le partite già giocate. Il codice controlla le giornate e il catalogo delle competizioni, senza mai mettere la chiave nel frontend.

### 2) Prepara Supabase

Crea/apri un progetto Free su <https://supabase.com/dashboard>.

Apri **SQL Editor**, incolla l'intero contenuto di `supabase/01-database.sql` e premi **Run**. Crea tabelle private con prefisso `novanta_p_` (quindi **non modifica** eventuali tabelle della precedente versione Novanta con SportAPI). Sono attivate RLS e non ci sono policy pubbliche.

Apri **Edge Functions → Secrets** e aggiungi:

| Nome | Valore |
|---|---|
| `PITCHAPI_KEY` | La tua chiave privata PitchAPI `pk_live_...` |
| `NOVANTA_CRON_SECRET` | Una stringa lunga e casuale, identica a quella che userai in Cron |
| `NOVANTA_ALLOWED_ORIGIN` | `https://TUOUSERNAME.github.io` (opzionale ma consigliato, **senza** `/novanta`) |
| `NOVANTA_APP_URL` | `https://TUOUSERNAME.github.io/novanta/` |

Puoi generare un secret casuale usando una query temporanea nel SQL Editor: `select encode(gen_random_bytes(32), 'hex');`.

Le variabili `SUPABASE_URL` e `SUPABASE_SECRET_KEYS` (oppure la vecchia `SUPABASE_SERVICE_ROLE_KEY`) sono fornite automaticamente da Supabase, e non devono essere scritte in `config.js`.

### 3) Pubblica la funzione

In Supabase apri **Edge Functions → Deploy a new function → Via Editor**.

- Nome funzione: **`novanta`**.
- Incolla **tutto** `supabase/02-novanta-edge-function.ts` nell'editor e fai Deploy.
- Nelle impostazioni della funzione, **disabilita Verify JWT**: l'app è intenzionalmente senza login. Le azioni pubbliche sono limitate a catalogo/partite/dettagli e alla sincronizzazione di preferiti identificati da UUID; per il monitor in background è richiesto un secret diverso.
- Copia l'indirizzo della funzione: `https://PROGETTO.supabase.co/functions/v1/novanta`.

**Prova copertura e collegamento** aprendo nel browser:

`https://PROGETTO.supabase.co/functions/v1/novanta?action=health`

Ti aspetti una risposta JSON con `ok:true`, `source:"PitchAPI"` e `catalog.competitions`. Qui puoi verificare se risultano presenti `serie-a`, `champions` e `coppa-italia`, e consultare gli elenchi `seasons` per la stagione 2026/27.

Poi prova un giorno in cui conosci una partita di Serie A o Champions:

`https://PROGETTO.supabase.co/functions/v1/novanta?action=fixtures&date=2026-11-24`

Il risultato può essere vuoto se non ci sono partite delle competizioni coperte in quel giorno. Per testare gli eventi prendi un `id` realmente restituito dalla lista e apri:

`https://PROGETTO.supabase.co/functions/v1/novanta?action=details&id=m_XXXXXX&section=events`

Per le statistiche: `section=stats`, `lineups`, `shots`, `advanced`, `heatmaps`, `players`.

### 4) Pubblica su GitHub Pages

Crea un repository pubblico `novanta` su GitHub oppure usa quello esistente.

Nel repository, carica nella **radice** (non dentro la cartella `novanta-pitchapi`) questi file del sito:

1. `index.html`
2. `styles.css`
3. `app.js`
4. `config.js`
5. `manifest.webmanifest`
6. `OneSignalSDKWorker.js`
7. `icon-180.png`, `icon-192.png`, `icon-512.png`

La cartella `supabase` e i file guida non sono necessari sul sito pubblico.

Modifica `config.js` da GitHub **Edit file** inserendo soltanto l'URL pubblico della funzione (non la chiave PitchAPI):

```js
window.NOVANTA_CONFIG = {
  endpoint: 'https://PROGETTO.supabase.co/functions/v1/novanta',
  oneSignalAppId: '',
};
```

In **Settings → Pages** seleziona *Deploy from a branch* → `main` → `/ (root)`. L'URL sarà tipicamente `https://TUOUSERNAME.github.io/novanta/`.

Apri il sito dal telefono. In Safari: **Condividi → Aggiungi alla schermata Home**. Le icone sono incluse. Le preferenze delle partite seguite restano memorizzate su quel dispositivo.

### 5) Controllo dei dati

Controlla una giornata realmente giocata: se l'app non mostra risultati ma `health` risponde correttamente, confronta le sezioni `catalog.competitions` e `seasons`. In presenza di errori `PitchAPI UNAUTHORIZED`, verifica che la chiave sia stata aggiunta ai **Secrets** e che tu stia usando quella produzione.

Se Coppa Italia non compare in `catalog.competitions`, è una **limitazione della copertura**, non una configurazione sbagliata; Novanta lo segnala e non produce partite fittizie. Per mantenerla servirebbe eventualmente un secondo fornitore.

## B — Attivare push e avvisi (facoltativo)

### 6) Configura OneSignal

Crea un account sul sito <https://onesignal.com/> e una nuova app **Web Push**. Imposta la URL del sito GitHub Pages. Sul sito è già presente `OneSignalSDKWorker.js`, predisposto per OneSignal Web SDK v16: configura nel pannello OneSignal il relativo worker nella sottocartella del tuo repository.

Copia l'**App ID** pubblico nel campo `oneSignalAppId` di `config.js`. Crea poi su Supabase questi due **Secrets** aggiuntivi:

| Nome | Valore |
|---|---|
| `ONESIGNAL_APP_ID` | ID pubblico della app OneSignal |
| `ONESIGNAL_REST_API_KEY` | **Chiave REST privata** OneSignal |

Sul dispositivo, apri Novanta → **Avvisi** → **Attiva notifiche push** e concedi il permesso. Su iPhone, Web Push richiede la PWA installata sulla schermata Home (iOS 16.4 o successivo). La scelta di eventi è separata per kickoff, gol/correzioni, espulsioni, intervallo e fine partita.

### 7) Attiva il monitor periodico

In `supabase/03-cron-template.sql`, sostituisci **entrambi** i segnaposto:

- `TUA-URL-SUPABASE` → `https://PROGETTO.supabase.co` (senza slash finale).
- `TUO-CRON-SECRET` → lo **stesso** valore inserito in `NOVANTA_CRON_SECRET` nei Secrets.

Esegui questo file nel **SQL Editor**. Usa le estensioni `pg_cron` e `pg_net` per invocare la funzione **ogni 5 minuti**. A ogni controllo Novanta verifica gli incontri seguiti, confronta le istantanee e genera una notifica sui cambiamenti rilevati. Per la prima istantanea non invia avvisi retroattivi. Le notifiche dipendono dalla frequenza di cron, dalla freschezza della fonte e dal servizio push; non sono garantite in tempo reale.

**Importante:** la semplice autorizzazione delle notifiche non significa che il monitor automatico sia attivo. Controlla il job nel pannello Cron di Supabase e i log della Edge Function. Prima prova con una partita seguita *prima del calcio d'inizio*.

## Scelte tecniche e limiti di sicurezza

- **No login**: un UUID casuale locale associa preferiti e iscrizione push. Non è un'identità autenticata; protezione adatta a una sperimentazione personale, non a una vasta base di utenti.
- **Sicurezza delle chiavi**: la chiave PitchAPI e la REST key OneSignal non passano mai per GitHub Pages. La funzione pubblica resta invocabile anche da altri client: se rendi il sito molto popolare, aggiungi autenticazione o rate limit a monte. Il controllo CORS non è un sistema di autenticazione.
- **Quota e caching**: cache server-side per i giorni e per i dettagli, polling leggero, gestione dei 404 per analisi non disponibili. PitchAPI dichiara nessun plafond standard, ma resta una politica fair-use e un limite specifico della rotta live.
- **Avvisi**: la rilevazione dei gol si basa sulle variazioni di punteggio fra istantanee; se il provider corregge il risultato, viene emesso un avviso di correzione. Espulsioni individuate dagli eventi della rotta live. Notifiche tardive o mancate restano possibili.
- **Distribuzione e dati**: verificare i termini di licenza/riutilizzo e i diritti su loghi e dati prima di un'eventuale app pubblica o commerciale. Questa versione non incorpora stemmi delle squadre.
- **Non registrato né verificato dal vivo**: senza le tue credenziali non abbiamo potuto confermare il catalogo 2026/27, la latenza degli eventi o la consegna push su dispositivo.

## Riferimenti ufficiali

- PitchAPI: <https://pitchapi.dev/> e <https://pitchapi.dev/get-api-key>
- Supabase, deployment da browser: <https://supabase.com/docs/guides/functions/quickstart-dashboard>
- Supabase secrets: <https://supabase.com/docs/guides/functions/secrets>
- Supabase Cron: <https://supabase.com/docs/guides/functions/schedule-functions>
- OneSignal SDK v16: <https://github.com/OneSignal/OneSignal-Website-SDK/blob/main/MIGRATION_GUIDE.md>
- Apple Web Push PWA: <https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/>

**Ultima verifica documentale**: 24 novembre 2026.
