# Słówka

A small static web app for studying and testing common lemmas across the languages in the registry (English, Polish, German, Spanish, French, Italian, Portuguese, Dutch, Russian, Japanese, and Mandarin Chinese). You pick any two — a prompt language and an answer language — type a translation, and get immediate correct / incorrect feedback. When the answer is shown, **each accepted form is listed with a short context** (gender, sense, register, or romanization).

One concept per card. Citation form for open-class words: nominative singular nouns, base adjectives, infinitive verbs. Closed-class gender families (articles, demonstratives, possessive and relative pronouns) are **one card** that accepts the nominative forms a learner would reasonably type.

## What you can do

- **Quiz mode** (default): type every answer; skip or flip counts as incorrect; score and missed-word review at the end. Tap the card, use **Flip (counts as miss)**, or press Space / Enter when you are not typing in the answer box. A later flip only turns the card. **Skip** is still there for the same miss.
- **Study mode**: type to check, or flip the card to see the translation without scoring. Tap the card, use **Flip**, or press Space / Enter when you are not typing in the answer box. Flip again to return to the prompt. Moving to the next card shows the front. A wrong typed answer still asks you to retype the correct form before continuing.
- **Focus:** All, or Weak words. Weak words are the ones you miss in this direction (lifetime or recent accuracy under 60%). A short round uses those first and fills with new cards when there are not enough. Choosing every card in the band keeps only the weak ones. With no misses recorded yet, the round still uses the whole band.
- **Progress:** a home-screen view for the selected language pair. Counts **Known** (via `isKnownPair` — last two combined answers correct), **Learning** (practiced but not known), **Not yet practiced**, and **Total**, with a stacked bar. **Hardest words** ranks by lowest combined-pair accuracy (minimum 3 attempts; ties break toward more misses) and flags weak words; a shortcut starts a Weak words quiz on the full pair deck. Custom words are included without double-counting overlaps with the built-in deck.
- **Sentence quiz:** a separate card and screen (`#sentence`). Once you know enough words for the language pair, it **composes** grammatical sentences from those words (varying structure with your vocabulary size and accuracy) and asks you to translate them. Practice in either direction feeds one combined score for the unordered pair (attempts, correct counts, and recent streak are merged at read time); the usual known/weak thresholds apply to that combined score. Per-direction docs stay separate. Function words and morphology rules stay in the client, so the sentences stay grammatical offline.
- **Any two different languages.** Prompt and answer each have a menu, plus a swap button. The pair is saved in this browser. A new visit starts at English → Polish.
- Frequency bands (first 100 / 250 / 500 / all, plus later slices) and round sizes of 10, 20, 50, or the whole band. When the pair includes Polish or German, that side’s frequency list decides which cards and which order. Other pairs share one concept list, ordered by the best Polish or German rank those cards have.
- **Any listed answer is correct** (case-insensitive, trimmed whitespace). Whether diacritics are required is set per language in the registry. A leading English *to* / *a* / *an* / *the* is optional on English answers. English infinitives also match in the other direction: if a card stores *cool*, typing *to cool* is accepted when the card is a verb or has no known part of speech; a stored *to cool* still accepts *cool*. Known non-verb cards (for example a noun) do not accept an extra leading *to*. Reveal still shows the stored form. Sentence quiz grading is unchanged, so *I want to go* still needs *to*. Mandarin also accepts pinyin with tone marks, tone numbers (*ni3 hao3*), or no tones, ignoring spaces. An on-screen letter bar appears for languages that list special letters (Polish, German, Spanish, French, Italian, Portuguese, Dutch).
- **Add a word** you came across. It is saved for the language pair you currently have selected (English → Polish and Polish → English share one list). Type it in one of those two languages. The app fills in the other, you confirm or edit it, then save.
- **Import words** pastes a list or short passage for the current pair. The app tokenizes it, skips what is already in the deck or My words, looks up the rest (Wiktionary in batches, MyMemory with a quota breaker), and shows a review screen grouped by status. Each lookup sense is its own accepted answer, the same as **Add a word**. Check the rows you want, edit lemma or translation when needed (comma, semicolon, or slash splits a typed list), then **Add N words** in one save. A draft is kept in this browser so you can resume after a reload or when MyMemory quota recovers. Entry points are on the home screen and in **Your words**.
- **Your words** join study and quiz for that pair: they are part of the full deck, and **My words** is a first-class choice under **Which words** (alongside the frequency bands). The start button names the selection (for example `Start quiz · My words (12)`). The list and My words follow the pair you pick; from the list or right after saving you can jump into **Quiz my words**. Search and pagination keep long lists usable. Edit or delete them from the list.
- **Sync** is optional. Without Firebase config, words and practice stay in this browser (`localStorage`). With Firebase, Google sign-in stores words and practice in Firestore. The first sign-in merges what is already saved on the device. Practice writes are debounced, one document per direction, not one write per answer.

Each language’s deck is a separate JSON file and is loaded when you need it. Custom words and practice history are the data stored per user. Practice history is one compact record per direction (`en_pl` is an English prompt with a Polish answer): correct and attempt counts, the last eight results, and an optional “I know this” mark. “Known” is derived from that record. It is not stored as a second list.

## Run locally

Needs Node.js 20+.

```bash
npm install
npm run dev
```

Then open the URL Vite prints (usually `http://localhost:5173/language-tool/`). The `base` is `/language-tool/` so the same asset paths work on GitHub Pages.

```bash
npm test          # unit tests for answer matching, accuracy, sentence templates, lookup, and sync
npm run build     # production build to dist/
npm run preview   # serve the production build
```

Copy `.env.example` to `.env` and fill in the Firebase web config if you want cloud sync locally. Leave the values empty to stay on this browser only. Restart `npm run dev` after changing `.env`.

The app is a Vite + React static site. GitHub Actions builds `dist/` and publishes it to GitHub Pages. The build job reads `VITE_FIREBASE_*` from the `github-pages` environment (variables, then secrets of the same name). If they are unset, the deployed site still builds and keeps words on the device. Pull requests run the CI workflow below. That workflow does not deploy.

**Live site:** https://joe-lazzarini.github.io/language-tool/

## Sentence quiz

Open **Sentence quiz** on the home screen. Sentences are composed from **your study vocabulary** for the pair (deck cards plus add-a-word), restricted to words whose combined pair score is known and not weak. Structure varies — attributive adjectives, coordination, subordination, negation, questions, tense, prepositional phrases — and scales with how many eligible words you know and how accurate you are. Four distinct sentences unlock a round of up to eight. The home card shows how many words are known for the pair when locked.

A word’s combined pair score counts as known when the last two graded answers across the merged recent window were correct (one Known/Learning status per pair). Weak for sentences means under 60% on that combined score. Flashcard **Weak words** focus still uses only the selected direction. Quiz and study checks are graded attempts; a quiz skip or quiz flip counts as a miss; a study flip does not. Sentence-quiz answers do not change word accuracy.

Closed-class function words live in the client. Slot metadata is in `grammar.json`, with runtime morphology for agreement and inflection when reliable; words without enough data are skipped for slots that need that form. Grading checks declension/conjugation/agreement, accepts free word order where natural (PL/RU), article flexibility from article-less prompts, and highlights mismatched words on reveal. Mandarin has no articles and no inflection (`很` before adjectives).

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request and on pushes to branches other than `main`. The job name is `ci` (that is the required-check name). It uses Node.js 20, caches npm packages from `package-lock.json`, and installs with `npm ci`. `package.json` has no `lint` script, so the lint step skips until one exists. The job then typechecks with `tsc -b`, runs `npm test` (`vitest run`), and runs `npm run build`. A newer push to the same branch or pull request cancels the older run.

Vitest includes `**/*.{test,spec}.?(c|m)[jt]s?(x)` (`vite.config.ts`). That pattern is every test file in the repo. The only suites are:

- `scripts/deploy-firestore-rules.test.mjs`
- `src/accuracy/remote.test.ts`
- `src/accuracy/rules.test.ts`
- `src/accuracy/schedule.test.ts`
- `src/accuracy/stats.test.ts`
- `src/components/AddWord.test.tsx`
- `src/components/AnswerReveal.test.tsx`
- `src/components/Home.test.tsx`
- `src/components/Session.test.tsx`
- `src/components/WordList.test.tsx`
- `src/components/WordList.scale.test.tsx`
- `src/components/ImportWords.test.tsx`
- `src/lib/advanceKey.test.ts`
- `src/lib/bulkCommit.test.ts`
- `src/lib/bulkDraft.test.ts`
- `src/lib/bulkImport.plan.test.ts`
- `src/lib/bulkSave.batch.test.ts`
- `src/lib/bulkMultiSense.test.ts`
- `src/lib/customWords.test.ts`
- `src/lib/repairJoinedAnswers.test.ts`
- `src/lib/deck.test.ts`
- `src/lib/firebaseConfig.test.ts`
- `src/lib/ime.test.ts`
- `src/lib/languages.test.ts`
- `src/lib/match.test.ts`
- `src/lib/mymemory.test.ts`
- `src/lib/pinyin.test.ts`
- `src/lib/practiceSetup.test.ts`
- `src/lib/translate.test.ts`
- `src/lib/wiktionary.test.ts`
- `src/sentence/SentenceCard.test.tsx`
- `src/sentence/check.test.ts`
- `src/sentence/generate.test.ts`

There is no second test runner. After the suite, CI compares that run with every `*.test.*` and `*.spec.*` file outside `node_modules` and `dist`, and fails if one was skipped.

Pushes to `main` do not run this workflow. **Deploy GitHub Pages** still builds and publishes `main`, then publishes Firestore rules.

### Require `ci` before merging

This repo’s automation token cannot edit rules. `POST /repos/joe-lazzarini/language-tool/rulesets` and `PUT /repos/joe-lazzarini/language-tool/branches/main/protection` both return `403 Resource not accessible by integration`. `GET /repos/joe-lazzarini/language-tool/rulesets` is `[]`, so no ruleset is on `main` yet. Until the check is required, a pull request can merge while `ci` is failing.

Add it under **Settings → Rules → Rulesets** (or the classic screen at **Settings → Branches**). The status check to require is `ci`. In the rules UI the row is often shown as `CI / ci`.

Agents merge with `git merge --no-ff origin/<branch>` on `main` and then push, because the pull-request merge API returns 403 for the agent token. GitHub accepts that push of a merge commit when the branch is up to date with `main` and `ci` has passed on the branch head. The merge commit itself does not need a status check. The ruleset below is only the status check, with branches not required to be up to date before using the GitHub merge button. Leave these rules off. Each one rejects that push:

- Require a pull request before merging
- Require linear history (merge commits are then forbidden)

If the local push is rejected, merge `main` into the branch, wait until `ci` is green on that new head, and run `git merge --no-ff` again. There is no bypass actor, so the owner is held to the same check. The local merge above is how a green branch still lands on `main`.

Run this after `ci` has succeeded at least once (the check name has to exist). It needs a token that can edit repository rules. `integration_id` `15368` is GitHub Actions, so only that app can satisfy the check.

```bash
gh api --method POST repos/joe-lazzarini/language-tool/rulesets \
  -H "Accept: application/vnd.github+json" \
  --input - <<'EOF'
{
  "name": "Require CI on main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": {
    "ref_name": {
      "include": ["refs/heads/main"],
      "exclude": []
    }
  },
  "rules": [
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": false,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          {
            "context": "ci",
            "integration_id": 15368
          }
        ]
      }
    }
  ]
}
EOF
```

On **Settings → Branches**, the same gate is a classic rule for `main`: enable “Require status checks to pass before merging”, add `ci`, and leave “Require branches to be up to date before merging” unchecked. Leave “Require a pull request before merging” and “Require linear history” off. A `PUT` of branch protection replaces the whole protection document, so prefer the ruleset command above, which only adds this check.

## Add a word

1. The card uses the prompt and answer languages already selected on the home screen.
2. Choose which of those two you saw the word in, and type it.
3. The app looks up the other language in this order:
   - the bundled deck (same accepted answers and short contexts as study mode)
   - [English Wiktionary](https://en.wiktionary.org/) (dictionary / citation forms, including gender and a short qualifier when the entry has them). Inflected forms such as *koty* or *cats* follow the lemma.
   - [MyMemory](https://mymemory.translated.net/) if Wiktionary has no hit. Those lines are a translation memory, so check the citation form before saving.
4. Edit the card text, the accepted answers, and the optional context, then save.

A saved card belongs to that unordered pair. Swapping direction does not create a second list. Frequency bands stay the built-in lists. **All** includes your words for the pair. **My words** is only your words for the pair.

## Import words

1. Open **Import words** from the home screen or **Your words**.
2. Choose the source language (one of the current pair), paste a list or passage, and keep or override the list/passage guess.
3. Preview shows how many tokens were found, how many are already known, how many will be looked up, and any truncation.
4. **Look up** runs the bulk engine (`src/bulk/`) with a progress bar. **Cancel** keeps finished rows.
5. Review groups: Ready (checked), Check (MyMemory or likely name, unchecked), Needs translation / Unrecognized (editable; selectable once both sides are filled), Failed (retry), Skipped (collapsed). Select all per group, edit fields, paginate (~100 rows).
6. **Add N words** writes the batch to My words in one action (`saveWords` → packed `wordPacks` shards when signed in). Duplicates are rechecked at save time. Success is shown after the local write; the remote batch is kicked off without blocking the UI.
7. The job draft is stored in `localStorage` per pair so a reload or a later day (MyMemory quota) can resume. Quota-exhausted and storage-full errors are surfaced with a clear message.

Re-pasting the same text adds nothing new once those lemmas are already in My words or the pair deck.

Cards saved before pairs existed had no `pair` field. On load, each of those cards is copied onto every unordered pair for which it already has both forms. Accepted answers and context are kept. The original id stays on the lexicographically first pair (so `de-en` before `en-pl`); the other copies use a stable id derived from it. Nothing is deleted. A card with fewer than two filled languages cannot be placed, so it stays stored and is left out of every list.

Firestore stores `pair` as a sorted two-code list (`firestore.rules`). A legacy document with no `pair` can still be read. The app writes `pair` the next time it syncs. Cards saved with the new languages need that rules file published.

## Cloud sync (Firebase Spark)

The project does not ship with a Firebase project. Create one, then set six variables on the `github-pages` environment and redeploy. The web config is public in the built JavaScript; `firestore.rules` is what keeps each person’s words and practice private. Practice history lives at `users/{uid}/accuracy/{from}_{to}` for the primary document (at most 1500 word ids and 200 KB). When a direction grows past that, the client adds overflow shards `{from}_{to}_1` … `_7` (same per-doc caps). Local storage keeps one merged document per direction (up to 12000 ids). Older clients only read and write the unsuffixed primary id.

1. Open the [Firebase console](https://console.firebase.google.com/) and create a project. Google Analytics is optional.
2. Project settings (gear) → **General** → **Your apps** → **Add app** → **Web** (`</>`). Register the app (nickname `slowka` is fine). You do not need Firebase Hosting. Copy the `firebaseConfig` values.
3. **Build → Authentication → Get started → Sign-in method → Google → Enable**. Pick a support email and save.
4. **Authentication → Settings → Authorized domains → Add domain** and add `joe-lazzarini.github.io`. `localhost` is already on the list, so local `npm run dev` can sign in too. The authorized domain is the host only, not the `/language-tool/` path.
5. **Build → Firestore Database → Create database**. Start in **production mode**. Pick a region close to you (for example `europe-west1`).
6. Give GitHub a key so the Pages workflow can publish `firestore.rules` with the site. Production mode denies every read and write until those rules are deployed.

   - Firebase console → Project settings (gear) → **Service accounts** → **Generate new private key**. Confirm the download. That JSON is the Firebase Admin SDK key. Do not commit it.
   - GitHub → **Settings → Environments → github-pages → Environment secrets → Add secret**.
   - Name: `FIREBASE_SERVICE_ACCOUNT`
   - Value: paste the whole JSON file.

7. On the same **github-pages** environment, under **Environment variables**, add these. Use the values from the web app config in step 2. The same names work as environment secrets if you prefer; the workflow checks variables first. Do not create a separate environment.

   | Name | Firebase field |
   | --- | --- |
   | `VITE_FIREBASE_API_KEY` | `apiKey` |
   | `VITE_FIREBASE_AUTH_DOMAIN` | `authDomain` (usually `YOUR_PROJECT_ID.firebaseapp.com`) |
   | `VITE_FIREBASE_PROJECT_ID` | `projectId` |
   | `VITE_FIREBASE_STORAGE_BUCKET` | `storageBucket` |
   | `VITE_FIREBASE_MESSAGING_SENDER_ID` | `messagingSenderId` |
   | `VITE_FIREBASE_APP_ID` | `appId` |

8. **Actions → Deploy GitHub Pages → Run workflow** (or push a commit). The workflow uploads the site first, then publishes `firestore.rules` with the service account. A rules failure does not stop the Pages deploy. The Firebase Admin SDK key from step 6 can release rules. It cannot pass the Firebase CLI's Service Usage preflight, so the workflow calls the Rules API directly. If that call is denied, open [IAM](https://console.cloud.google.com/iam-admin/iam) for the project, edit the service account named in the log (`client_email` in the JSON), add the role **Firebase Rules Admin**, and re-run the workflow. Sign in with Google on the live site and add a word; it should appear on another browser after you sign in there.

For local development, put the same six values in `.env` (see `.env.example`). An incomplete config is ignored: the app shows that cloud sync is not configured and keeps using this browser.

## Data

`public/data/catalog.json` lists concepts (`id`, part of speech, frequency `ranks`, and a `concept` key). `public/data/langs/<code>.json` maps each concept id to that language’s form. The app fetches the catalog once, then the two language files for the pair you picked, and the rest in the background. Add-a-word waits for those two files, and only fills that pair.

Each form has:

- `text` — prompt / citation display (slash-joined for gender families). Romanization is not part of the prompt.
- `accepted` — `{ text, context? }[]` — every typed answer that counts as correct, with an optional short gloss shown on reveal. `context: "romanization"` marks a Latin spelling of a Russian or Japanese form.

Approximate usable cards (see `meta.coverage` after a rebuild):

| Pair | Source of the cards |
| --- | --- |
| English ↔ Polish | 1000 KWJP Polish lemmas with English glosses |
| English ↔ German | 1000 UD German-GSD lemmas with English glosses |
| Polish ↔ German | the 1000 Polish lemmas mapped to a German citation form |
| Any other pair | concepts that have both translations, deduped by the English citation head |

Ranks are language-specific. The “first 100” of EN→DE is the 100 most frequent German lemmas, not the German translations of the first 100 Polish lemmas. Spanish → French has no frequency list of its own, so it follows the best Polish or German rank and collapses entries that share an English head. Distinct Polish words that only overlap in English stay separate on the Polish and German lists.

**Gaps.** There is no perfect 1:1 across languages at every frequency rank. German articles (`der`, `ein`) have no Polish equivalent and stay on the English↔German side only. Russian and Japanese have no articles, so those cards are absent there. Some high-frequency Polish function words share a German citation form (for example *móc*, *można*, *potrafić* → *können*); those remain separate Polish→German cards. A few Polish↔German mappings are sense-approximations for learner use.

**Added languages.** Spanish, French, Italian, Portuguese, Dutch, Russian, and Japanese sit on the same concepts. Closed-class families (articles, demonstratives, pronouns, a handful of core verbs and prepositions) are written by hand in `scripts/extra_langs.py`. Other rows are the first sense in the English Wiktionary translation list. That can be the wrong part of speech, a near-synonym, or missing. Portuguese follows the Wiktionary line “Portuguese” (often European) and also accepts a form when that line, the “Brazilian Portuguese” alias, or a hand entry lists it.

**Russian and Japanese answers.** Type the native script or the Latin form stored on the card.

- Russian: Cyrillic, or a letter-by-letter transliteration (`что` → `chto`, `ё` → `e`, `щ` → `shch`). Stress marks are ignored. `ё` and `е` both count. The reveal list shows the transliteration. It is a learner convenience, not a scholarly system — `что` is `chto`, and the complementizer also accepts `shto`.
- Japanese: kanji or kana, or Hepburn romaji. Macrons are optional (`kyō` and `kyo` match). When the stored romaji has a macron, the `ou` / `uu` spelling is accepted too (`tōkyō` and `toukyou`). Dakuten stay significant (`が` is not `か`). There is no on-screen kana keyboard; use the device IME. Cards whose Wiktionary line had no `tr=` parameter accept the native script only — the reveal list is the full set of accepted answers.

### Mapping rules

Rules live in `scripts/families.py` and are applied by `npm run deck` (`scripts/build-deck.py`).

**One concept per card.** Merge when the frequency lists would otherwise show the same idea twice:

1. **Gender / citation paradigms** listed as separate lemmas — Polish demonstratives *ten* and *to* become one card that also accepts **ta**. Typed answers: *ten*, *ta*, *to*. German articles and gendered determiners that were already one UD lemma (*der*, *ein*, *dieser*, …) stay one card and accept nominative gender-mates (*der* / *die* / *das*, *ein* / *eine*, …).
2. **Short/long or spelling doublets** of the same word — *tu* / *tutaj*, *dziś* / *dzisiaj*, *znów* / *znowu*, *choć* / *chociaż*, *jeśli* / *jeżeli*.
3. **Function-word synonyms with the same English prompt** — *lub* / *albo* (“or”), *też* / *także* (“also”), *że* / *iż* (“that”), plus the same-concept pair *samochód* / *auto*.

**Do not merge:** aspectual pairs (*robić* / *zrobić*), or distinct lexemes that only overlap in English (*wiedzieć* / *znać*, *ale* / *lecz*). Personal pronouns with different English glosses (*on* “he” vs *ona* “she”) stay separate.

**Accepted answers.** Every card accepts all of its `accepted` forms, not only the citation head. Closed-class Polish items that occupy a single KWJP slot still accept nominative gender-mates a learner would type (*który* / *która* / *które*, *mój* / *moja* / *moje*, *w* / *we*, *się* / *siebie*, …). After check, skip, or flip, each of those forms is listed with its context.

Merged-away slots are backfilled from the next KWJP / UD-GSD lemmas so each pair stays at 1000 cards.

### Frequency sources

**Polish ranking** comes from [Wiktionary: Frequency lists/Polish/KWJP](https://en.wiktionary.org/wiki/Wiktionary:Frequency_lists/Polish/KWJP), a lemma list based on the *Korpus Współczesnego Języka Polskiego* (KWJP), publications from 2011–2020. Entries that appear as more than one part of speech are merged and re-ranked by **average reduced frequency**.

Citation: W. Kieraś, M. Marciniak, M. Łaziński, M. Woliński, K. Bojałkowska, W. Eźlakowski, Ł. Kobyliński, D. Komosińska, K. Krasnowska-Kieraś, M. Rudolf, A. Tomaszewska, J. Wołoszyn, N. Zawadzka-Paluektau, “Korpus Współczesnego Języka Polskiego. Dekada 2011–2020,” *Język Polski* 105(2):5–20, 2025. https://jezyk-polski.pl/index.php/jp/article/view/1062

The ranked lemma list used by the rebuild script is saved at `scripts/kwjp-lemmas.txt`.

**German ranking** is computed from [Universal Dependencies German-GSD](https://universaldependencies.org/treebanks/de_gsd/index.html) (CC BY-SA 4.0): lemma frequencies over the treebank, then filtered to dictionary/citation forms (inflections collapsed; most proper names, abbreviations, and foreign tokens dropped). The ranked list is saved at `scripts/de-lemmas.txt`.

Citation: R. McDonald et al., “Universal Dependency Annotation for Multilingual Parsing,” ACL 2013; UD German-GSD release.

**English glosses** follow [English Wiktionary](https://en.wiktionary.org/) (CC BY-SA 4.0 / GFDL), with learner-facing overrides for high-frequency function words. Polish↔German citation forms are in `scripts/pl-de.tsv`.

To rebuild:

```bash
npm run data          # optional; refresh scripts/pl-en.json from KWJP + Wiktionary (needs network)
npm run translations  # optional; refresh scripts/cache/wiki-forms.json (needs network, resumable)
npm run deck          # merge every registry language into public/data/catalog.json and public/data/langs/
```

`npm run deck` applies hand overrides even when the Wiktionary cache is missing. Open-class translations for the extra languages come from the cache.

## Add a language

No UI or matcher edit. The registry is the list.

1. Add an object to `LANGUAGES` in `src/lib/languages.ts`. Keep the first fields in this order, because `scripts/registry.py` reads them: `code`, `name`, `nativeName`, `wiktionary`, `wiktionaryAliases`. Then set `flag`, `locale`, `specialLetters`, `optionalPrefixes`, `diacritics` (`required`, `strip-latin`, or `strip`), `foldChars` (only for substitutions that are not combining marks), `capitalizeLookup`, `pivot` (leave this `false` unless this language replaces English as the Wiktionary gloss language — only one language should be the pivot), and `answerHint`.
2. Add deck data:
   - Hand-check closed-class cards in `scripts/extra_langs.py` (`BY_PL`, `BY_DE`, or `BY_CONCEPT`). A language key set to `[]` means “no translation” and blocks Wiktionary for that card. A missing key falls through to Wiktionary, so a new language does not require editing every existing pack.
   - Run `npm run translations` so the cache includes the new Wiktionary name, then `npm run deck`.
3. `npm run deck` writes `public/data/langs/<code>.json`. The pickers, letter bar, add-a-word fields, and answer checker follow the registry.
4. Firestore already allows up to 32 forms on a saved card, and `pair` is two short language codes. Past 32 forms, raise `forms.size()` in `firestore.rules`. A new language code does not need a rules edit.

English, Polish, and German citation forms still come from the frequency-list build (`scripts/build-deck.py` and `scripts/families.py`), not from the Wiktionary cache. Do not add those three codes to the cache step expecting it to replace them.

## Project layout

```
public/data/catalog.json      concept ids, ranks, part of speech
public/data/langs/<code>.json forms for one language, loaded on demand
public/data/sentences/        sentence frames, grammar.json slot metadata
firestore.rules               per-user Firestore rules (words, and accuracy primary + shards at 1500 ids each)
firebase.json                 points the Firebase CLI at those rules
.env.example                  Vite names for the Firebase web config
scripts/families.py           merge rules, gender paradigms, backfill
scripts/registry.py           reads LANGUAGES from src/lib/languages.ts
scripts/extra_langs.py        hand families + Wiktionary cache attach
scripts/fetch-translations.py refreshes scripts/cache/wiki-forms.json
scripts/pl-en.json            Polish lemmas + English glosses
scripts/de-lemmas.txt         UD-GSD rank → German lemma
scripts/de-glosses.tsv        German lemma → English gloss
scripts/pl-de.tsv             Polish lemma → German citation form
scripts/build-dataset.py      rebuild Polish glosses
scripts/build-deck.py         merge the multilingual deck
src/lib/languages.ts          language registry (the list to edit)
src/App.tsx                   study + quiz UI
src/components/AddWord.tsx    look up, confirm, and save a card
src/components/WordList.tsx   edit or delete saved words
src/components/AnswerReveal.tsx  accepted answers + context on reveal
src/lib/deck.ts               pair filtering and session cards
src/lib/loadDeck.ts           lazy-load catalog + one file per language
src/lib/translate.ts          deck, then Wiktionary, then MyMemory
src/lib/customWords.ts        local store and account merge
src/lib/match.ts              answer checking
src/accuracy/                 per-direction accuracy, known derivation, weak-card selection
src/sentence/                 offline sentence quiz (composer, morphology, checker, screen)
```
