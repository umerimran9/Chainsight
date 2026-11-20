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

### Run Bybit AML locally

Keep the `Bybit_EC` workspace next to `Chainsight`. The Python service reads the
original inference code, trained `FlowShield_GraphSAGE` artifacts, and prepared data.
Start it from `Chainsight` in a separate PowerShell terminal.

```powershell
py -m pip install -r requirements-bybit-api.txt -r ..\Bybit_EC\Flowshield_ICDM\FlowShield_ETH\P4_SARs_generation\requirements_inference.txt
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
and generated reports stay in the separate Bybit workspace.

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS
