# Installs Friday, or finishes an install that stopped halfway. Windows.
#
#   irm https://raw.githubusercontent.com/sathvikc/friday/main/install.ps1 | iex
#
# It works while the repository is public. For a private one, clone it yourself and run .\install.ps1 there.
# $env:FRIDAY_DIR (where to put it), $env:FRIDAY_BRANCH and $env:FRIDAY_REPO change the defaults.
# Arguments go to `friday install`.
function Install-Friday {
  $repo = if ($env:FRIDAY_REPO) { $env:FRIDAY_REPO } else { 'https://github.com/sathvikc/friday.git' }
  $dir = if ($env:FRIDAY_DIR) { $env:FRIDAY_DIR } else { Join-Path $HOME '.local\share\friday' }
  $branch = if ($env:FRIDAY_BRANCH) { $env:FRIDAY_BRANCH } else { 'main' }

  # `throw`, not `exit`: under `iex`, exit would close the window.
  if (-not (Get-Command git -ErrorAction SilentlyContinue)) { throw 'Friday needs git: https://git-scm.com/downloads' }
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Friday needs Node.js 22 or newer: https://nodejs.org/en/download' }
  if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw 'Friday needs npm, which comes with Node.js: https://nodejs.org/en/download' }
  $node = (node --version)
  if ([int]($node -replace '^v(\d+)\..*$', '$1') -lt 22) { throw "Friday needs Node.js 22 or newer, and this is ${node}: https://nodejs.org/en/download" }

  if (Test-Path (Join-Path $dir '.git')) {
    Write-Host "Friday is already in $dir; building it as it is."
  } elseif ((Test-Path $dir) -and (Get-ChildItem $dir -Force | Select-Object -First 1)) {
    throw "$dir exists and isn't Friday. Move it, or set `$env:FRIDAY_DIR to another folder."
  } else {
    Write-Host 'Getting Friday...'
    git clone --quiet --branch $branch $repo $dir
    if ($LASTEXITCODE -ne 0) { throw "Couldn't get $repo. If it is private, clone it yourself and run .\install.ps1 there." }
  }

  Write-Host 'Building it...'
  Push-Location $dir
  try {
    # npm.cmd: script execution is off by default on Windows, and npm.ps1 needs it.
    npm.cmd ci --no-audit --no-fund --loglevel=error | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Installing packages failed; what npm said is above.' }
    npm.cmd run build --silent
    if ($LASTEXITCODE -ne 0) { throw 'The build failed; what it said is above.' }
  } finally {
    Pop-Location
  }
  node (Join-Path $dir 'dist\src\cli.js') install @args
}

Install-Friday @args
