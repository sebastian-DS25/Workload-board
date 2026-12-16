# Workload Board i Azure

Én App Service kører både API (FastAPI) og frontend. Data ligger i PostgreSQL,
og login sker med Microsoft (Entra ID).

## App-indstillinger

| Navn | Indhold |
|---|---|
| `DATABASE_URL` | Forbindelse til PostgreSQL. Påkrævet. Læg den som en Key Vault-reference |
| `STATS_VIEWERS` | E-mails, der må se statistik, adskilt af komma. Tom = ingen |
| `AZURE_TENANT_ID`, `AZURE_CLIENT_ID` | Kun hvis standardværdierne i `backend/auth.py` ikke passer |

`STATS_VIEWERS` sammenlignes med brugernavnet fra Microsoft-loginet. Det er
normalt det samme som e-mailen. Mangler knappen hos en, der burde have adgang,
viser `user` i svaret fra `/api/me` (browserens netværksfane) det rigtige navn.
Ændringer i indstillingen kræver genstart af appen.

I Entra ID skal *Assignment required* være slået til og teamets gruppe tildelt.
API'et tjekker, at loginet er ægte, men det er Entra, der afgør, hvem der må
logge ind. Appens adresse skal være registreret som redirect URI (type SPA).

## Opsætning af appen

| Hvor | Værdi |
|---|---|
| Runtime | Python 3.12, Linux |
| Startup command | `python -m uvicorn main:app --app-dir backend --host 0.0.0.0 --port 8000` |
| `SCM_DO_BUILD_DURING_DEPLOYMENT` | `true` (installerer `requirements.txt`) |
| Health check path | `/api/health` (slå den først til, når databasen er sat op) |
| Authentication (Easy Auth) | Slået fra. Appen håndterer selv Microsoft-loginet |

App registration i Entra: *Authentication → Single-page application* med appens
adresse uden skråstreg til sidst. Tilladelser: `User.Read`, `openid`, `profile`.

## Læg appen op

Fra en pc, der kan nå appens `.scm.`-adresse:

1. Kør `powershell -ExecutionPolicy Bypass -File .\build_deploy.ps1`.
2. Åbn `C:\workload-deploy` i VS Code, højreklik på appen i Azure-udvidelsen,
   og vælg *Deploy to Web App*.
3. Åbn appens SSH-vindue i portalen, og kør `python backend/setup_db.py`.
   Det opretter tabellerne og tilføjer nye kolonner. Kør det første gang, og
   hver gang `backend/schema.sql` er ændret. Data slettes ikke.

## Byg frontend

`backend/dist` er den byggede frontend og skal opdateres efter ændringer i `src`:

```bash
npm install && npm run build && rm -rf backend/dist && cp -R dist backend/dist
```

## Skift fra Supabase

Gør det uden for arbejdstid, så ingen skriver i det gamle board imens.

1. Læg appen op, og opret tabellerne som beskrevet ovenfor.
2. Test login, board og statistik.
3. Eksportér fra Supabase, og importér som beskrevet øverst i
   `backend/import_supabase.py`. Testdata med samme dato eller id overskrives.
   Andre testdage i `workload_log` skal slettes først.
4. Sammenlign antallet af rækker i `workload_log` i Supabase og Azure.
5. Giv teamet den nye adresse, og luk det gamle board.
6. Behold eksporten som backup et sikkert sted, før Supabase-projektet slettes.

## Merge til main

**Vent med at merge til `main`, til skiftet er sket.** Et push til `main`
udgiver frontenden på GitHub Pages, og denne version virker kun sammen med
API'et. `deploy.yml` afviser derfor at udgive den. Slet `.github/workflows/deploy.yml`, når
GitHub Pages ikke længere bruges.
