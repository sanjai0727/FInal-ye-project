# OceanMind AI – Automated Oceanographic Dataset Acquisition
# OceanMind AI – Multimodal Platform for Ocean Data Analysis, Anomaly Detection and Predictive Monitoring

Multimodal Platform for Ocean Data Analysis, Anomaly Detection and Predictive Monitoring.
End-to-end oceanographic intelligence platform built on real Indian Ocean datasets (`20°E–120°E`, `60°S–30°N`, `2020–2024`).

## Project Configuration
## Verified Raw Datasets (`C:\projects\final yr project\datasets\raw\`)

- **Study Region**: Entire Indian Ocean
- **Bounding Box**: `20°E` to `120°E`, `60°S` to `30°N` (`lon: [20, 120]`, `lat: [-60, 30]`)
- **Collection Period**: `2020-01-01` to `2024-12-31`
- **Storage Root**: `C:\projects\final yr project\`
| Source | Dataset | Files | Size | Coverage | Validation |
|---|---|---|---|---|---|
| **ARGO** | GDAC Float Profiles (`TEMP`, `PSAL`, `PRES` + QC) | 60 | 20.07 GB | 2020-01-01 .. 2024-12-31 | 60 / 60 PASS |
| **Copernicus Marine** | `GLOBAL_MULTIYEAR_PHY_001_030` / `cmems_mod_glo_phy_my_0.083deg_P1M-m` (`thetao`, `so`, `uo`, `vo`, `zos`) | 25 | 9.31 GB | 2020-01-01 .. 2024-12-01 | 25 / 25 PASS |
| **NOAA Daily OISST v2.1** | `ncdc_oisst_v2_avhrr_by_time_zlev_lat_lon` / NCEI v2.1 (`sst`, `anom`, `err`, `ice`) | 60 | 1.36 GB | 2020-01-01 .. 2024-12-31 | 60 / 60 PASS |
| **NASA Aqua MODIS** | `MODISA_L3m_CHL` (`chlor_a`) | Extensible | Pending | Manual guide in `datasets/raw/nasa/README_NASA_DOWNLOAD.md` | Ready |

## Directory Structure
## Architecture

```text
OceanMind_AI/
├── datasets/
│   ├── raw/
│   │   ├── argo/          # Discrete ARGO float profiles (GDAC via argopy)
│   │   ├── copernicus/    # Gridded reanalysis / multiyear physics (Copernicus Marine)
│   │   ├── noaa/          # Gridded Daily OISST v2.1 (NOAA ERDDAP)
│   │   └── nasa/          # Manual download instructions & satellite ocean-colour files
│   ├── processed/         # Harmonized / preprocessed datasets (separate from raw)
│   └── metadata/          # dataset_catalog.csv & validation_report.csv
├── scripts/               # Acquisition, validation, and cataloguing scripts
├── logs/                  # dataset_download.log
├── notebooks/             # Exploratory & preprocessing notebooks
├── requirements.txt       # Pinned Python dependencies
└── README.md
```
- **Backend (`C:\projects\final yr project\backend\`)**: Python 3.11, FastAPI, SQLAlchemy, Alembic, Xarray + Dask (lazy subsetting), Scikit-learn (Isolation Forest), PyTorch (GRU/LSTM), ReportLab (PDF), grounded RAG + configurable LLM Assistant.
- **Frontend (`C:\projects\final yr project\frontend\`)**: React 18, Vite, TypeScript, Tailwind CSS, Plotly.js, Leaflet.

## Scientific Data Handling Rules
## Installation & Setup (Windows)

1. Raw datasets are preserved in their original format and never overwritten or prematurely combined.
2. Quality-control (QC) flags and original scientific variable names/units are preserved.
3. Missing values are **not** interpolated or filled during raw acquisition.
4. Discrete profiles (ARGO), gridded ocean physics/SST (Copernicus, NOAA), and satellite ocean-colour data (NASA) require separate preprocessing prior to multimodal fusion.
1. **Environment variables**:
   Copy `.env.example` to `.env` if customizing PostgreSQL or LLM API keys (`LLM_PROVIDER`, `OPENAI_API_KEY`, `GEMINI_API_KEY`).
   ```powershell
   Copy-Item C:\projects\final yr project\.env.example C:\projects\final yr project\.env
   ```

## Usage
2. **Database migrations (Alembic)**:
   ```powershell
   Set-Location C:\projects\final yr project\backend
   C:\projects\final yr project\.venv\Scripts\alembic.exe upgrade head
   ```

Activate the virtual environment:
3. **Optional standalone forecast training** (kept separate from dashboard startup):
   ```powershell
   C:\projects\final yr project\.venv\Scripts\python.exe C:\projects\final yr project\backend\train_forecast.py --source noaa --parameter sst --model-type gru --epochs 15
   ```

## Demo Startup Commands

Open **two** PowerShell terminals:

**Terminal 1 – Backend API (`http://127.0.0.1:8000`)**:
```powershell
C:\projects\final yr project\.venv\Scripts\Activate.ps1
Set-Location C:\projects\final yr project\backend
C:\projects\final yr project\.venv\Scripts\uvicorn.exe app.main:app --host 127.0.0.1 --port 8000
```
API docs available at `http://127.0.0.1:8000/docs`.

Scripts under `scripts/`:
- `download_argo.py` – Automated yearly Indian Ocean ARGO profile downloads via `argopy`
- `download_copernicus.py` – Copernicus Marine `GLOBAL_MULTIYEAR_PHY_001_030` metadata inspection & subset download
- `download_noaa.py` – NOAA Daily OISST v2.1 downloads via NOAA ERDDAP
- `validate_netcdf.py` – Automated NetCDF verification and `validation_report.csv` generation
- `create_catalog.py` – Metadata inspection and `dataset_catalog.csv` generation
**Terminal 2 – Frontend UI (`http://localhost:5173`)**:
```powershell
Set-Location C:\projects\final yr project\frontend
npm run dev
```
Open `http://localhost:5173` in your browser.

## Running Backend Tests

```powershell
Set-Location C:\projects\final yr project\backend
C:\projects\final yr project\.venv\Scripts\pytest.exe tests\test_api.py -v
```
