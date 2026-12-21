#Requires -Version 7
# 只处理本机已签名的 APK。清单和包写入新目录，脚本不签名也不发布。
param(
    [Parameter(Mandatory)][string]$Apk,
    [Parameter(Mandatory)][string]$Output,
    [Parameter(Mandatory)][string]$Notes,
    [string]$Previous,
    [string]$Package = 'app.lian.mobile',
    [string]$BuildTools = (Join-Path $env:ANDROID_HOME 'build-tools/36.0.0')
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

# 读取打包后的真实信息，拒绝调试包、无效签名或多签名。
function Read-LianReleasePackage([string]$File) {
    $badging = & (Join-Path $BuildTools 'aapt2.exe') dump badging $File
    if ($badging -match '^application-debuggable' -or $badging[0] -notmatch "^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'") {
        throw '必须提供可识别的非调试 APK'
    }
    $identity = @{ Package=$Matches[1]; Code=[long]$Matches[2]; Name=$Matches[3] }
    $signers = @(& (Join-Path $BuildTools 'apksigner.bat') verify --print-certs $File |
        Select-String '^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})$')
    if ($signers.Count -ne 1 -or $identity.Package -cne $Package) { throw '包名或签名数量不符' }
    $identity.Signer = $signers[0].Matches[0].Groups[1].Value
    return $identity
}

# --- 身份连续性和发布元数据 ---
$file = Get-Item -LiteralPath $Apk
$release = Read-LianReleasePackage $file.FullName
if ($Previous) {
    $last = Read-LianReleasePackage (Get-Item -LiteralPath $Previous).FullName
    if ($release.Signer -ne $last.Signer -or $release.Code -le $last.Code) {
        throw '必须与上一版同签名且内部编号递增'
    }
}
if ($file.Length -gt 128MB -or $file.Length -le 0 -or $release.Code -lt 1 -or
        $release.Code -gt 2100000000 -or $release.Name.Length -gt 80 -or $release.Name -match '\p{Cc}' -or
        [string]::IsNullOrWhiteSpace($Notes) -or $Notes.Length -gt 4096) { throw '清单字段超出客户端允许范围' }
if (Test-Path -LiteralPath $Output) { throw '请选择尚不存在的目录，避免覆盖已发布的版本' }
$dest = New-Item -ItemType Directory -Path $Output
$asset = Join-Path $dest.FullName 'LianBoard.apk'
Copy-Item -LiteralPath $file.FullName -Destination $asset
$hash = (Get-FileHash -LiteralPath $asset -Algorithm SHA256).Hash.ToLowerInvariant()
if ($hash -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) { throw '复制失败' }
[ordered]@{
    channel='native'
    code=$release.Code
    name=$release.Name
    date=Get-Date -Format 'yyyy-MM-dd'
    notes=$Notes.Trim()
    bytes=$file.Length
    sha256=$hash
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $dest.FullName 'latest.json') -Encoding utf8NoBOM
Write-Output "已生成 $($release.Package) $($release.Name)（$($release.Code)）的本地发行文件"
