param(
  [string]$Docker = "docker",
  [string]$Image = "ragtron-r2-grader:smoke"
)

$ErrorActionPreference = "Stop"
$repo = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$scratchRoot = Join-Path $repo "tmp"
$scratch = Join-Path $scratchRoot ("r2-docker-" + [guid]::NewGuid().ToString())

& $Docker version --format "{{.Server.Version}}" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Docker Desktop is not running or this account cannot access docker_engine." }

New-Item -ItemType Directory -Force -Path $scratch | Out-Null
try {
  $context = Join-Path $scratch "context"
  New-Item -ItemType Directory -Force -Path (Join-Path $context "ragtron") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $context "data\private\ragtron\r2\hidden_tests") | Out-Null
  Copy-Item -LiteralPath (Join-Path $repo "ragtron\r2") -Destination (Join-Path $context "ragtron\r2") -Recurse
  Copy-Item -LiteralPath (Join-Path $repo "tests\fixtures\r2-hidden-tests\test_smoke.py") -Destination (Join-Path $context "data\private\ragtron\r2\hidden_tests\test_smoke.py")

  $starter = Join-Path $scratch "starter"
  $previousSecret = $env:RAGTRON_R2_VARIANT_SECRET
  $env:RAGTRON_R2_VARIANT_SECRET = "docker-smoke-organizer-secret"
  Push-Location $repo
  try {
    py -3 -m ragtron.r2.starter --output $starter --room 123456 --team smoke | Out-Host
  } finally {
    Pop-Location
    $env:RAGTRON_R2_VARIANT_SECRET = $previousSecret
  }
  Copy-Item -LiteralPath (Join-Path $repo "ragtron\r2\reference_pipeline.py") -Destination (Join-Path $starter "pipeline\retriever.py") -Force

  $archive = Join-Path $scratch "submission.zip"
  py -3 -c "from pathlib import Path; from zipfile import ZipFile, ZIP_DEFLATED; import sys; root=Path(sys.argv[1]); out=Path(sys.argv[2]); z=ZipFile(out,'w',compression=ZIP_DEFLATED); z.write(root/'kit-manifest.json','kit-manifest.json'); z.write(root/'pipeline'/'retriever.py','pipeline/retriever.py'); z.close()" $starter $archive
  if ($LASTEXITCODE -ne 0) { throw "Could not create the smoke submission archive." }

  & $Docker build --pull=false -f (Join-Path $context "ragtron\r2\Dockerfile.grader") -t $Image $context
  if ($LASTEXITCODE -ne 0) { throw "Docker image build failed." }

  & $Docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 --cpus 1 --memory 768m --pids-limit 64 --tmpfs /tmp:rw,noexec,nosuid,size=64m,mode=1777 --tmpfs /workspace:rw,noexec,nosuid,size=16m,uid=65534,gid=65534,mode=700 --mount "type=bind,src=$archive,dst=/input/submission.zip,readonly" $Image
  if ($LASTEXITCODE -ne 0) { throw "Docker smoke grade failed." }
} finally {
  if (Test-Path -LiteralPath $scratch) {
    Remove-Item -LiteralPath $scratch -Recurse -Force
  }
}
