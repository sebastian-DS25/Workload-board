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

## Byg frontend

`backend/dist` er den byggede frontend og skal opdateres efter ændringer i `src`:

```bash
npm install && npm run build && rm -rf backend/dist && cp -R dist backend/dist
```

## Skift fra Supabase

Gør det uden for arbejdstid, så ingen skriver i det gamle board imens.

1. Kør `backend/schema.sql` i Azure-databasen.
2. Læg appen op, og test login, board og statistik.
3. Eksportér fra Supabase, og importér som beskrevet øverst i
   `backend/import_supabase.py`. Testdata med samme dato eller id overskrives.
   Andre testdage i `workload_log` skal slettes først.
4. Sammenlign antallet af rækker i `workload_log` i Supabase og Azure.
5. Giv teamet den nye adresse, og luk det gamle board.
6. Behold eksporten som backup et sikkert sted, før Supabase-projektet slettes.

## Merge til main

**Vent med at merge til `main`, til skiftet er sket.** Et push til `main`
udgiver frontenden på GitHub Pages, og denne version virker kun sammen med
API'et. Det gamle board ville gå ned. Slet `.github/workflows/deploy.yml`, når
GitHub Pages ikke længere bruges.
