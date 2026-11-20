# Chainsight Web App Documentation

## 1. Product overview

Chainsight is a browser-based Ethereum investigation workbench for analysts. It
combines blockchain data retrieval, explainable risk scoring, smart-contract
source scanning, and fund-flow analysis in one interface.

The application is designed around three questions:

1. **Which transactions deserve attention?**
2. **Does a Solidity contract contain common vulnerability patterns?**
3. **How do funds move through connected addresses, and do those movements
   resemble laundering behavior?**

Chainsight currently focuses on Ethereum mainnet. The interface displays
results as scores, severity labels, charts, tables, explanations, and
downloadable reports.

## 2. Main capabilities

### 2.1 Suspicious transaction detection

The transaction module accepts data from three sources:

- An Ethereum wallet or contract address queried through Etherscan.
- A CSV file upload or pasted CSV text.
- A manually entered transaction.

Each transaction receives:

- A score from 0 to 99.
- A `low`, `medium`, or `high` risk level.
- Contributing factors and human-readable explanations.
- Sender, recipient, value, gas, timestamp, status, and input-data details.

The results workspace includes:

- Transaction count, average score, high-risk count, medium-risk count, and
  total ETH volume.
- A low/medium/high risk distribution chart.
- A score histogram.
- A value-versus-risk scatter plot.
- A sortable and filterable transaction table.
- A selected-transaction explanation panel.
- A chart of the most common risk drivers.
- CSV export of scored transactions.
- Links to Etherscan for real transaction hashes.

### 2.2 Smart-contract vulnerability detection

The contract module accepts uploaded `.sol` files or pasted Solidity source
from the retained DIVE dataset. The adapter verifies the source against the
frozen file hashes and uses an original numeric filename to resolve duplicates.

The scanner evaluates eight vulnerability classes:

1. Reentrancy
2. Access Control
3. Arithmetic
4. Unchecked Return Values
5. Denial of Service
6. Bad Randomness
7. Front Running
8. Time Manipulation

The report contains the verified contract ID, dataset split, and eight model
predictions. Each label shows TF-IDF, LightGBM, and hybrid scores alongside its
frozen decision threshold and verdict. The page charts the hybrid scores and
thresholds, shows the submitted source, and supports JSON and CSV exports and
a copyable summary.

### 2.3 Anti-money-laundering analysis

The AML module accepts a full Ethereum transaction hash. It runs the Bybit
classifier for every eligible matching transfer and displays the verdict,
score, and dataset day. An unmatched query returns a
coverage message. The page opens evidence for the first flagged transfer, or
the first match when none are flagged. Analysts can switch transfers, inspect
an asset-specific Sankey diagram, export transfer records, and request a Gemini
report with linked evidence citations when configured. The Sankey initially
shows the seed and upstream and downstream records when parallel activity is
available. The full evidence view includes parallel transfers. A view that
contains a cycle displays each recorded transfer as a separate band.

## 3. Application navigation and pages

The shared shell is implemented in
[`src/components/app/AppShell.tsx`](../src/components/app/AppShell.tsx).
It provides the Chainsight brand, responsive navigation, and the following
routes:

| Route | Page | Purpose |
| --- | --- | --- |
| `/` | Overview | Explains the three modules and links to each workflow. |
| `/transactions` | Suspicious Transactions | Fetches, imports, manually enters, scores, explains, filters, and exports transactions. |
| `/contracts` | Contract Vulnerabilities | Scores verified DIVE Solidity with the frozen hybrid. |
| `/aml` | Anti-Money Laundering | Traces Ethereum value flows and visualizes suspicious patterns. |

Each page defines its own title, description, and Open Graph metadata through
TanStack Router route configuration.

### Overview page

The overview page is a module directory. Each module card contains an icon,
short description, key capabilities, and an action link. It is intentionally
lightweight and does not perform network requests.

### Shared layout

The shell:

- Uses a left sidebar on large screens.
- Switches to horizontally scrollable navigation on smaller screens.
- Wraps all routes in the shared application frame.
- Displays the Ethereum mainnet, Etherscan, and Bybit data-source note.
- Uses the shared `PageHeader`, `Panel`, `Stat`, `RiskBadge`, `ScoreDial`, and
  `SourceNote` components for consistent presentation.

## 4. Architecture

### 4.1 Frontend

The frontend is a React application using:

- TypeScript.
- TanStack Router.
- TanStack React Query.
- TanStack Start server functions.
- Recharts for data visualizations.
- Radix UI primitives and local UI wrappers.
- Tailwind CSS v4.
- Lucide icons.
- Sonner toast notifications.

Route components own page-level state such as input values, loading state,
selected rows, filters, thresholds, and the current report. Server functions
are invoked through `useServerFn`.

### 4.2 Server-function boundary

Server functions are defined in
[`src/lib/analysis.functions.ts`](../src/lib/analysis.functions.ts). They
validate input with Zod before calling external services or scoring logic:

| Function | Input | Behavior |
| --- | --- | --- |
| `scoreAddress` | Ethereum address and limit from 5 to 200 | Fetches address transactions from Etherscan and scores them. |
| `scoreTransactions` | Up to 5,000 transaction objects | Scores imported or manually supplied transactions. |
| `scanContractCode` | Solidity source up to 200,000 characters and an optional filename | Returns frozen hybrid predictions for a matched DIVE contract. |
| `scoreAml` | Ethereum transaction hash | Runs the Bybit classifier. |
| `getAmlEvidence` | Transaction hash, dataset day, transfer ID | Retrieves the selected transfer's prepared evidence. |
| `generateAmlReport` | Transaction hash, dataset day, transfer ID | Requests the Bybit Gemini report. |

These functions run on the server so API keys and model-service credentials
are not exposed to browser code.

### 4.3 Data retrieval

Etherscan integration is isolated in
[`src/lib/etherscan.server.ts`](../src/lib/etherscan.server.ts). It uses the
Etherscan V2 API with `chainid=1` for Ethereum mainnet.

The transaction module retrieves address history using `account / txlist`.
Bybit AML looks up transactions and evidence from the local prepared dataset.

The integration normalizes Etherscan's string fields into the application
transaction model:

- Wei to ETH.
- Wei-per-gas to gwei.
- String error flags to booleans.
- Addresses to lowercase.

The server spaces Etherscan requests by 400 ms per process and applies a timeout.

### 4.4 Scoring service abstraction

All scoring passes through
[`src/lib/models.server.ts`](../src/lib/models.server.ts). Transaction scoring
supports two sources:

- **Model mode:** calls an analyst-owned model service.
- **Heuristic mode:** uses the built-in transparent rules when the model URL is
  not configured or the model call fails.

The frontend receives the same response shapes in both modes. The UI displays
the source and an explanatory fallback note when applicable.

Contract scanning and AML call their own DIVE and Bybit Python services. An
unavailable service or an input outside its dataset produces a coverage or
availability message.

## 5. Scoring and detection logic

### 5.1 Transaction heuristic scoring

The built-in transaction engine begins with a baseline contribution and adds
points for observable signals:

- Interaction with a known mixer.
- Very high or high transfer value.
- Exact round ETH amounts.
- Failed execution.
- Gas price anomaly relative to the batch median or a high absolute gas price.
- Contract creation.
- Unlimited ERC-20 approval input.
- Self-transfer.
- Burst activity by the same sender within 60 seconds.
- Zero-value contract calls with input data.

The final score is clamped to 0-99. Risk levels are assigned as follows:

- `low`: below 35.
- `medium`: 35 through 64.
- `high`: 65 and above.

The heuristic is an investigative aid, not a financial-crime determination.

### 5.2 DIVE hybrid scoring

The DIVE service loads the original scanner and verifies the frozen artifact
checksums. It uses prepared PRE features for the identified contract. The
scanner combines TF-IDF Logistic Regression and LightGBM PRE with the frozen
40/60 weights and applies the saved threshold for each label.

### 5.3 Bybit AML scoring

The Python adapter calls `BybitInference.predict` with the configured dataset
days and held-out test transfers. The engine looks up the prepared
GraphSAGE and Llama embeddings, applies the saved normalization, and runs the
trained fusion classifier. The page displays the predicted label and
flagged-class score without converting either to a heuristic risk tier. Gemini
reports are requested separately and use the selected transfer's prepared
investigation evidence.

## 6. Data contracts

Core TypeScript types are defined in
[`src/lib/types.ts`](../src/lib/types.ts).

### Transaction

`Tx` contains:

- `hash`
- `from`
- `to`
- `value` in ETH
- `gasPrice` in gwei
- `gasUsed`
- `timeStamp` as Unix seconds
- `isError`
- `input`

`ScoredTx` extends a transaction with `score`, `level`, and `factors`.

### Contract report

`DiveReport` contains the match metadata, model identifier, and eight
predictions. Each prediction includes both component scores, the hybrid score,
the threshold, and the detection decision.

### AML report

`BybitScore` contains predictions per transfer and Gemini availability.
`BybitEvidence` contains transfer records, per-asset Sankey data, and coverage details.
`BybitReport` contains the Gemini analysis, evidence citations, and model ID.

## 7. CSV behavior

CSV utilities are implemented in
[`src/lib/csv.ts`](../src/lib/csv.ts).

Accepted transaction columns include:

```text
hash, from, to, value, gasPrice, gasUsed, timeStamp, isError, input
```

The parser also recognizes common aliases such as `txhash`, `transaction
hash`, `value_eth`, `amount`, `gas_price`, `gas_used`, `timestamp`, `time`,
`error`, `status`, and `data`.

Only `from` and `to` are mandatory. Missing numeric values default to zero,
missing hashes receive a row-based identifier, and timestamps may be Unix
seconds or parseable date strings.

Exports use the shared `toCsv` utility and browser downloads via
`downloadFile`.

## 8. UI and visual design

The design system is defined in
[`src/styles.css`](../src/styles.css).

Key design characteristics:

- Warm off-white light theme with a dark-theme token set.
- IBM Plex Sans for interface text.
- IBM Plex Mono for addresses, scores, and technical values.
- Fraunces for major headings.
- Semantic low, medium, and high risk colors.
- Reusable bordered panels and soft shadows.
- Responsive layouts that collapse multi-column dashboards on smaller screens.

Charts use Recharts and follow the semantic risk color tokens. The AML flow
graph is a custom SVG visualization implemented in
[`src/components/app/BybitSankey.tsx`](../src/components/app/BybitSankey.tsx).
Nodes are arranged by depth, edge width represents ETH value, and selecting a
node focuses related connections.

## 9. Error handling and resilience

The application exposes errors rather than silently presenting invalid
success-shaped results:

- Zod rejects invalid server-function input.
- Page actions show failures through toast notifications.
- Etherscan failures are logged on the server and returned to the user.
- Transaction model-service failures use the transaction rules and add a source
  note. The DIVE page reports coverage or service errors alongside the form.
- Empty results receive an explicit message.
- AML reports uncovered queries and unavailable services, while evidence coverage
  and Gemini errors appear alongside the selected transfer.
- The root route provides a 404 screen.
- The root error boundary logs errors, reports them through the Lovable error
  reporter, and offers retry/navigation actions.
- CSRF middleware protects TanStack Start server-function requests.

## 10. Configuration

The following server-side environment variables are supported:

| Variable | Required | Purpose |
| --- | --- | --- |
| `ETHERSCAN_API_KEY` | Required for live blockchain queries | Authenticates Etherscan V2 requests. |
| `MODEL_API_URL` | Optional | Base URL for transaction scoring. |
| `MODEL_API_KEY` | Optional | Bearer token sent to the transaction model service. |
| `DIVE_API_URL` | Optional | DIVE service URL. Defaults to `http://127.0.0.1:8766`. |
| `DIVE_API_KEY` | Optional for local use | Shared bearer token for the DIVE service. |
| `BYBIT_API_URL` | Optional | Bybit service URL. Defaults to `http://127.0.0.1:8765`. |
| `BYBIT_API_KEY` | Optional for local use | Shared bearer token for the Bybit service. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | For Gemini reporting | Python service credentials and enabled model ID. |

The transaction model service exposes `POST /score/transactions`. The DIVE
service exposes `POST /score/contract`.

The Bybit service exposes:

```text
POST /score/aml
POST /score/aml/evidence
POST /score/aml/report
```

Model calls are made only from server code. Secret values must remain in the
deployment secret manager and must not be added to client code or committed to
the repository.

## 11. Local development

Install dependencies and start the Vite development server:

```bash
npm install
npm run dev
```

Other useful commands:

```bash
npm run build
npm run lint
npm run test
npm run format
```

The project also includes Bun lock/configuration files, but the documented
scripts are the package scripts in `package.json`.

## 12. Testing

The current tests cover:

- Route matching for the overview page.
- Mixer interaction risk scoring.
- Low-risk scoring for a plain transfer.
- DIVE source preservation, label mapping, validation of all eight predictions,
  threshold consistency, and coverage errors.
- Bybit request validation, multi-transfer predictions, uncovered queries,
  unavailable service handling, and separate report errors.

Tests are located under
[`src/test/`](../src/test/). The test setup uses Vitest and Testing Library
dependencies. The tests intentionally avoid requiring live Etherscan or model
service access.

## 13. Current boundaries and limitations

- The application analyzes Ethereum mainnet only.
- No user authentication, workspace accounts, or persistent investigation
  history are implemented in the inspected code.
- Etherscan API access requires a configured key.
- Etherscan rate limits and availability affect live queries.
- AML coverage is limited to Bybit test transfers with prepared features in
  the configured days. Its evidence comes from the prepared fund-flow data.
- Mixer identification is based on a static address map and can become stale.
- Heuristic scores indicate signals, not proof of criminal activity or code
  exploitability.
- DIVE scores the retained contracts whose sources match the frozen manifests.
  Its scores estimate dataset labels and require analyst review.
- Model-service output is trusted for score values after basic numeric
  normalization; the connected service should validate its own response.
- Browser exports are generated locally and are not stored by the server.

## 14. Recommended analyst workflow

1. Open **Suspicious Transactions** and fetch recent activity for an address,
   or import a known dataset.
2. Sort by score and inspect the highest-risk transactions.
3. Review the factor explanation rather than relying only on the aggregate
   score.
4. Use **Anti-Money Laundering** on a covered transaction hash and inspect
   the model prediction and its transfer evidence.
5. Request a Gemini report and open its evidence citations before using the findings.
6. If a contract is in DIVE, open **Contract Vulnerabilities**, submit the
   original Solidity source, and review the model scores and saved thresholds.
7. Export transaction, flow, or contract results for case management.
8. Treat results as triage evidence and conduct manual verification before
   making compliance, legal, or security decisions.

## 15. Important source locations

- [`src/routes/index.tsx`](../src/routes/index.tsx): overview page.
- [`src/routes/transactions.tsx`](../src/routes/transactions.tsx):
  transaction workflow and dashboard.
- [`src/routes/contracts.tsx`](../src/routes/contracts.tsx): contract scanner
  and report.
- [`src/routes/aml.tsx`](../src/routes/aml.tsx): AML tracing and report.
- [`src/lib/analysis.functions.ts`](../src/lib/analysis.functions.ts):
  validated server functions.
- [`src/lib/models.server.ts`](../src/lib/models.server.ts): model integration
  and heuristic engines.
- [`src/lib/etherscan.server.ts`](../src/lib/etherscan.server.ts): Etherscan
  integration.
- [`src/lib/types.ts`](../src/lib/types.ts): shared data types and thresholds.
- [`src/components/app/AppShell.tsx`](../src/components/app/AppShell.tsx):
  navigation and layout.
- [`src/components/app/BybitSankey.tsx`](../src/components/app/BybitSankey.tsx):
  AML fund-flow visualization.
- [`src/components/app/ui-bits.tsx`](../src/components/app/ui-bits.tsx):
  shared dashboard components.
