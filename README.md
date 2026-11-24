# Welcome to your Lovable project

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Open your project in the [Lovable editor](https://lovable.dev) and keep building.

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: connect the project to GitHub and every change made in Lovable is committed straight to your repository.
- **Full ownership**: this code is yours. Push to your repository and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

For a detailed description of the application's pages, components, features,
data flow, scoring logic, configuration, and limitations, see
[Web App Documentation](docs/WEB_APP_DOCUMENTATION.md).

### Run BCCC transaction scoring locally

The fitted model, metadata, and preprocessor are bundled under
`inference_engines/bccc`. Keep `AKHIR` beside `Chainsight` with
`BCCC_cleaned.csv`, or provide its folder with `--workspace`. The service checks the
files against the model metadata and indexes the dataset at startup.

```powershell
py -3.14 -m venv .venv-bccc.local
.\.venv-bccc.local\Scripts\python.exe -m pip install -r requirements-bccc-api.txt
.\.venv-bccc.local\Scripts\python.exe bccc_api.py
```

Open `/transactions` in the WebApp and choose **Transaction hash**. The example
buttons exercise both sides of the saved Random Forest threshold. The **Inspect
live evidence** button uses `ETHERSCAN_API_KEY` from the WebApp server environment
to retrieve the Ethereum mainnet transaction and receipt. The evidence view
shows receipt-derived fields. The Random Forest scores hashes covered by BCCC
using their 74 stored inputs. For each score, **Why this score?** uses TreeSHAP
to show the baseline, the six largest feature effects, and the combined effect
of the remaining features. The service checks that they add up to the score.

The service listens at `http://127.0.0.1:8767`. Use `--workspace` for a different
dataset location and `BCCC_API_URL` in the WebApp server environment for a
different service address. Set the same `BCCC_API_KEY` in both processes when
enabling bearer authentication.

Check feature parity with the same Python environment.

```powershell
.\.venv-bccc.local\Scripts\python.exe audit_bccc_features.py --metadata-sample 250 --details-csv (Join-Path $env:TEMP 'bccc-parity.csv')
```

The JSON summary and per-hash CSV report all 74 model inputs. The audit checks
receipt-derived values and matches ERC-20 and ERC-721 transfer contracts against
the BCCC row. It separately replays candidate token formulas using the
metadata already stored in BCCC. A match in that replay verifies a formula for
the supplied inputs. End-to-end parity requires recovering the same inputs
from the original data source for that transaction.

Use a new path for `--details-csv`. The default cache contains the 50 verified
Etherscan pairs. For another sample, pass `--cache-dir` with one subfolder per
hash containing `eth_getTransactionByHash.json` and
`eth_getTransactionReceipt.json`. The checker reads JSON-RPC response envelopes
directly or inside the existing cache's `payload` property. Add
`--require-parity` to exit with code 1 when a pair is discarded or an input
is unresolved, missing, or mismatched.

To validate another extractor, pass `--candidate-csv .\extracted.csv`. Include
`hash`, `block_number`, and the raw input column names from
`RF_hyperparameter_tuning/final_model_metadata.json`. Supply amounts in the
training units, including wei for transaction value. Missing columns count as
unresolved inputs.

### Watch live Ethereum transactions

Module 1 opens on **BCCC replay** and scores the frozen BCCC evaluation split
(decile 9) in block and transaction position order. Use the playback controls
and decision filter to explore the replay. Each row opens a separate analysis
page with the saved RF threshold, TreeSHAP charts, and an English explanation.

Open **Live Ethereum evidence** to watch current Ethereum activity. Set `ETHERSCAN_API_KEY` in the WebApp
server environment and run the BCCC API. The default Ethereum mainnet feed
processes one sample per block at two confirmations and stays within the latest
ten confirmed blocks. Enter an address and select **Watch address** to follow its
top-level transactions at six confirmations. The browser saves the feed cursor and
the latest 25 rows. Select a row to inspect the transaction and export evidence.

A verified receipt and matching BCCC hash and block can use the stored BCCC
features. Other hashes show **Unscored** with their receipt evidence because the
tuned model's 74 live inputs have yet to pass parity.

### Run Bybit AML locally

The GraphSAGE AML engine, trained weights, and normalization artifacts are bundled
under `inference_engines/bybit`. Keep the `Bybit_EC` workspace next to
`Chainsight` for the prepared features, semantic transaction data, and reports.
Start it from `Chainsight` in a separate PowerShell terminal.

```powershell
py -m pip install -r requirements-bybit-api.txt -r inference_engines/bybit/requirements_inference.txt
py bybit_api.py
```

Start the WebApp with `npm run dev` and open `/aml`. Use the following known
flagged Ethereum transaction hash to test the workflow.

```text
0xa015c51d030a29662479010a08ea93b0d287adde1131cd133424ee846a84919e
```

The WebApp uses `http://127.0.0.1:8765` by default. Set `BYBIT_API_URL` in the
WebApp server environment to override it.
Set the same `BYBIT_API_KEY` in both processes if you protect the service with a
bearer credential.

Use `--code-root` and `--dataset-root` when the Bybit workspace lives elsewhere.
Use `--days first` for a quicker one-day demo. The API verifies the local model
files and features the first time it looks up each day. For report generation,
set `GEMINI_API_KEY` and `GEMINI_MODEL` in the Python server environment or pass
`--gemini-model` with a model ID enabled for your Gemini project. The service also
loads the `.env` next to the Bybit data directory. Trained weights, data, keys,
and generated reports are loaded from the locations described above.

### Run the DIVE contract scanner locally

The DIVE scanner and frozen model artifacts are bundled under
`inference_engines/dive`. Keep the `ZENODO-FYP-SC` workspace next to
`Chainsight` to supply the source manifest, canonical Solidity files, and
prepared features. The API verifies the bundled registry and model artifacts
at startup.

```powershell
py -m venv .venv-dive
.\.venv-dive\Scripts\python.exe -m pip install -r requirements-dive-api.txt
.\.venv-dive\Scripts\python.exe dive_api.py
```

Open `/contracts` in the WebApp and upload an original `.sol` file from the
DIVE `DIVE_Final_Hybrid_Experiment/data/cleaned_sources` folder. For example,
`7.sol` flags only Denial of Service. Retain numeric filenames so the scanner
can distinguish records with identical source. The API listens at
`http://127.0.0.1:8766`. Use `--workspace` if the data lives elsewhere and set
`DIVE_API_URL` in the WebApp server environment if you use a different URL.
Set the same `DIVE_API_KEY` in both processes when you enable bearer credentials.

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS
