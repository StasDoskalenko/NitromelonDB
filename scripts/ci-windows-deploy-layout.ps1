# Deploys a react-native-windows app built with `run-windows --no-deploy`, the way Visual Studio's
# DeployAppRecipe.exe does for run-windows: copy the files the build's .appxrecipe lists into its
# layout folder (bin/<arch>/<configuration>/AppX), install the framework packages the build put next
# to its signed package (Windows App Runtime, VCLibs), register the layout, and exempt the app from
# loopback isolation.
#
# Why not let run-windows deploy: from runner image windows-2025-vs2026 20261213.340 on,
# DeployAppRecipe.exe (VS 18) crashes in its own telemetry with a FileLoadException for
# System.Text.Json 9.0.0.0 before it deploys anything, and run-windows fails with DeployRecipeFailure
# (exit code 100).
#
# Run it with Windows PowerShell (powershell.exe), which has the Appx module built in:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ci-windows-deploy-layout.ps1 `
#     -PackageProject <folder of the .wapproj> [-Arch x64] [-Configuration Release]
param(
  [Parameter(Mandatory = $true)][string]$PackageProject,
  [string]$Arch = 'x64',
  [string]$Configuration = 'Release'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# MSBuild escapes paths in the recipe (%28 for '(' in "Program Files (x86)")
function ConvertFrom-MSBuildEscape([string]$Value) { [Uri]::UnescapeDataString($Value.Trim()) }

$project = (Resolve-Path -LiteralPath $PackageProject).Path
$outDir = Join-Path $project "bin\$Arch\$Configuration"
$recipe = Get-ChildItem -LiteralPath $outDir -Filter '*.build.appxrecipe' | Select-Object -First 1
if (-not $recipe) { throw "No .build.appxrecipe in $outDir. Build the app first." }
[xml]$xml = Get-Content -LiteralPath $recipe.FullName -Raw
$ns = @{ m = 'http://schemas.microsoft.com/developer/msbuild/2003' }
$layout = ConvertFrom-MSBuildEscape (Select-Xml -Xml $xml -XPath '//m:LayoutDir' -Namespace $ns).Node.InnerText
$appName = (Select-Xml -Xml $xml -XPath '//m:PackageIdentityName' -Namespace $ns).Node.InnerText.Trim()

# The layout holds exactly the recipe's files (RemoveNonLayoutFiles)
Write-Output "Copying the layout to $layout"
if (Test-Path -LiteralPath $layout) { Remove-Item -LiteralPath $layout -Recurse -Force }
$files = Select-Xml -Xml $xml -XPath '//m:AppXManifest | //m:AppxPackagedFile' -Namespace $ns
foreach ($file in $files) {
  $source = ConvertFrom-MSBuildEscape $file.Node.GetAttribute('Include')
  $target = Join-Path $layout (ConvertFrom-MSBuildEscape $file.Node.PackagePath)
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -Force
}
Write-Output "Copied $(@($files).Count) files"

# Registering an unsigned layout needs Developer Mode (run-windows turns it on the same way)
$unlock = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock'
if (-not (Test-Path $unlock)) { New-Item -Path $unlock | Out-Null }
New-ItemProperty -Path $unlock -Name AllowDevelopmentWithoutDevLicense -PropertyType DWord -Value 1 -Force | Out-Null

# The frameworks the manifest depends on, which the build copies next to its signed package
# (Not -Include: Windows PowerShell's matches nothing when a folder in the path has a wildcard)
$dependencies = @(Get-ChildItem -Path (Join-Path $project "AppPackages\*_$($Arch)_Test\Dependencies\$Arch\*") |
    Where-Object { $_.Extension -in '.appx', '.msix' })
if (-not $dependencies) { throw "No framework packages under $project\AppPackages\*_$($Arch)_Test\Dependencies\$Arch" }
foreach ($dependency in $dependencies) {
  Write-Output "Installing $($dependency.Name)"
  # A newer version that's already installed also satisfies the dependency; if nothing does,
  # registering the app below fails and names the missing framework.
  try { Add-AppxPackage -Path $dependency.FullName } catch { Write-Warning "$($dependency.Name): $($_.Exception.Message)" }
}

Write-Output "Registering $appName"
Add-AppxPackage -Register (Join-Path $layout 'AppxManifest.xml') -ForceApplicationShutdown
$family = (Get-AppxPackage -Name $appName).PackageFamilyName
if (-not $family) { throw "$appName isn't installed after registering its layout" }

# Lets the app reach Metro and the sync server on 127.0.0.1
CheckNetIsolation.exe LoopbackExempt -a "-n=$family"
if ($LASTEXITCODE) { throw "CheckNetIsolation failed with exit code $LASTEXITCODE" }
Write-Output "Deployed $family"
