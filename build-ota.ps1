<#
.SYNOPSIS
    Automated Signed OTA Release Builder for My GYM Plan (com.codebytushu.gymplan)
.DESCRIPTION
    1. Increments versionCode in android/app/build.gradle and updates versionName
    2. Syncs web assets into android/app/src/main/assets/www
    3. Builds signed release APK (:app:assembleRelease) with codebytushu-release.keystore
    4. Copies signed APK to root GymPlan.apk, apk/GymPlan.apk, and public/apk/GymPlan.apk
    5. Prepends new release entry into releases[] (keeps up to 25 previous releases) in both
       public/apk/version.json and apk/version.json (plus ota-manifest.json)
    6. Verifies signature via apksigner and metadata via aapt2
#>
param(
    [string]$VersionName = "",
    [string]$Notes = "",
    [string[]]$Points = @(),
    [switch]$NoIncrement
)

$ErrorActionPreference = "Stop"
$RepoRoot = $PSScriptRoot
$GradleFile = Join-Path $RepoRoot "android\app\build.gradle"
$PublicVersionJson = Join-Path $RepoRoot "public\apk\version.json"
$ApkVersionJson = Join-Path $RepoRoot "apk\version.json"
$OtaManifestJson = Join-Path $RepoRoot "ota-manifest.json"

Write-Host "`n=== My GYM Plan OTA Release Automation ===" -ForegroundColor Cyan

# 1. Read current versionCode & versionName from android/app/build.gradle
$gradleContent = Get-Content $GradleFile -Raw
if ($gradleContent -notmatch 'versionCode\s+(\d+)') {
    throw "Could not find versionCode in $GradleFile"
}
$currentCode = [int]$Matches[1]

if ($gradleContent -notmatch 'versionName\s+"([^"]+)"') {
    throw "Could not find versionName in $GradleFile"
}
$currentName = $Matches[1]

if ($NoIncrement) {
    $newCode = $currentCode
    $newName = if ($VersionName) { $VersionName } else { $currentName }
} else {
    $newCode = $currentCode + 1
    if ($VersionName) {
        $newName = $VersionName
    } else {
        $parts = $currentName.Split('.')
        if ($parts.Length -eq 3 -and ($parts[2] -match '^\d+$')) {
            $patch = ([int]$parts[2]) + 1
            $newName = "$($parts[0]).$($parts[1]).$patch"
        } else {
            $newName = "$currentName.1"
        }
    }
}

$summaryNote = if ($Notes) { $Notes } else { "Release v$newName (Build $newCode) with stability & performance improvements" }
$releasePoints = if ($Points.Count -gt 0) { $Points } else { @($summaryNote) }

Write-Host "VersionCode: $currentCode -> $newCode" -ForegroundColor Yellow
Write-Host "VersionName: $currentName -> $newName" -ForegroundColor Yellow

# 2. Update android/app/build.gradle
if (-not $NoIncrement) {
    $gradleContent = [regex]::Replace($gradleContent, 'versionCode\s+\d+', "versionCode $newCode", 1)
    $gradleContent = [regex]::Replace($gradleContent, 'versionName\s+"[^"]+"', "versionName `"$newName`"", 1)
    Set-Content -Path $GradleFile -Value $gradleContent -NoNewline

    # Sync ota-manifest.json
    if (Test-Path $OtaManifestJson) {
        $otaManifest = Get-Content $OtaManifestJson -Raw | ConvertFrom-Json
        $otaManifest.version = $newName
        $otaManifest.buildNumber = [int]$otaManifest.buildNumber + 1
        $otaManifest.nativeVersionCode = $newCode
        $otaManifest.releasedAt = (Get-Date).ToString("yyyy-MM-dd")
        $otaManifest.notes = "v${newName}: $summaryNote"
        $utf8NoBom = New-Object System.Text.UTF8Encoding $false
        [System.IO.File]::WriteAllText($OtaManifestJson, ($otaManifest | ConvertTo-Json -Depth 6), $utf8NoBom)
    }

    # Sync index.html badges
    $indexPath = Join-Path $RepoRoot "index.html"
    if (Test-Path $indexPath) {
        (Get-Content $indexPath -Raw) -replace [regex]::Escape("v$currentName"), "v$newName" | Set-Content -Path $indexPath -NoNewline
    }
}

# 3. Sync Web Assets into Android www
Write-Host "`nSyncing web assets into android/app/src/main/assets/www..." -ForegroundColor Cyan
Push-Location $RepoRoot
node sync-assets.js
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "sync-assets.js failed" }
Pop-Location

# 4. Build Signed Release APK
Write-Host "`nBuilding signed release APK (:app:assembleRelease)..." -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "android")
& .\gradlew.bat :app:assembleRelease --no-daemon
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Gradle assembleRelease failed" }
Pop-Location

$releaseApk = Join-Path $RepoRoot "android\app\build\outputs\apk\release\GymPlan.apk"
if (-not (Test-Path $releaseApk)) {
    throw "Signed release APK not found at $releaseApk"
}

# 5. Copy Signed Release APK to root, apk/, and public/apk/
$destRootApk = Join-Path $RepoRoot "GymPlan.apk"
$destApkFolder = Join-Path $RepoRoot "apk\GymPlan.apk"
$destPublicApk = Join-Path $RepoRoot "public\apk\GymPlan.apk"

New-Item -ItemType Directory -Force -Path (Split-Path $destApkFolder) | Out-Null
New-Item -ItemType Directory -Force -Path (Split-Path $destPublicApk) | Out-Null

Copy-Item -Path $releaseApk -Destination $destRootApk -Force
Copy-Item -Path $releaseApk -Destination $destApkFolder -Force
Copy-Item -Path $releaseApk -Destination $destPublicApk -Force

$apkBytes = (Get-Item $destPublicApk).Length
$apkMb = [math]::Round($apkBytes / 1048576, 1)
Write-Host "Copied signed APK ($apkMb MB) to root, apk/, and public/apk/" -ForegroundColor Green

# Update fileSize in ota-manifest.json
if (Test-Path $OtaManifestJson) {
    $otaManifest = Get-Content $OtaManifestJson -Raw | ConvertFrom-Json
    $otaManifest.fileSize = "$apkMb MB"
    $utf8NoBom = New-Object System.Text.UTF8Encoding $false
    [System.IO.File]::WriteAllText($OtaManifestJson, ($otaManifest | ConvertTo-Json -Depth 6), $utf8NoBom)
}

# 6. Prepend New Release into cumulative releases[] (preserve up to 25 previous releases)
$utcIso = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
$existingReleases = @()
if (Test-Path $PublicVersionJson) {
    try {
        $prevObj = Get-Content $PublicVersionJson -Raw | ConvertFrom-Json
        if ($prevObj.releases) {
            $existingReleases = @($prevObj.releases | Where-Object { [int]$_.versionCode -ne $newCode })
        }
    } catch {}
}

$newReleaseEntry = [ordered]@{
    versionCode = $newCode
    versionName = $newName
    updatedAt   = $utcIso
    points      = $releasePoints
}

$combinedReleases = @($newReleaseEntry) + ($existingReleases | Select-Object -First 25)

$versionManifest = [ordered]@{
    versionCode = $newCode
    versionName = $newName
    apkUrl      = "https://raw.githubusercontent.com/Tushpendra-Kumar/my-gym-plan/main/public/apk/GymPlan.apk"
    notes       = $summaryNote
    updatedAt   = $utcIso
    releases    = $combinedReleases
}

$jsonOut = $versionManifest | ConvertTo-Json -Depth 8
$utf8NoBom = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText($PublicVersionJson, $jsonOut, $utf8NoBom)
[System.IO.File]::WriteAllText($ApkVersionJson, $jsonOut, $utf8NoBom)
Write-Host "Updated cumulative version manifests (total releases stored: $($combinedReleases.Count))" -ForegroundColor Green

# 7. Verify APK Signature (apksigner) & Metadata (aapt2)
$sdkRoot = $env:ANDROID_HOME
if (-not $sdkRoot) { $sdkRoot = $env:ANDROID_SDK_ROOT }
if (-not $sdkRoot) { $sdkRoot = "$env:LOCALAPPDATA\Android\Sdk" }

$buildToolsRoot = Join-Path $sdkRoot "build-tools"
if (Test-Path $buildToolsRoot) {
    $latestTools = Get-ChildItem $buildToolsRoot -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if ($latestTools) {
        $apksigner = Join-Path $latestTools.FullName "apksigner.bat"
        $aapt2 = Join-Path $latestTools.FullName "aapt2.exe"

        if (Test-Path $apksigner) {
            Write-Host "`nVerifying APK signature via apksigner..." -ForegroundColor Cyan
            & $apksigner verify --print-certs $destPublicApk
            if ($LASTEXITCODE -ne 0) { throw "apksigner verification failed!" }
        }
        if (Test-Path $aapt2) {
            Write-Host "`nDumping APK package metadata via aapt2..." -ForegroundColor Cyan
            & $aapt2 dump badging $destPublicApk | Select-String -Pattern "^package:"
        }
    }
} else {
    Write-Host "Android SDK build-tools not found under $sdkRoot; skipping apksigner/aapt2 CLI check." -ForegroundColor DarkYellow
}

Write-Host "`n✅ OTA Release Build Complete: v$newName (versionCode $newCode, $apkMb MB)" -ForegroundColor Green
