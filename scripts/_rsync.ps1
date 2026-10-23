param([string[]]$Files)
$ErrorActionPreference = "Stop"
Import-Module Posh-SSH
$pass = ConvertTo-SecureString "Admin@123." -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential("ubuntu", $pass)
$local = "D:\project\AI_Builder_ENV"
$remote = "/home/ubuntu/AI_Builder_ENV"
foreach ($f in $Files) {
    $src = Join-Path $local $f
    if (-not (Test-Path $src)) { "SKIP (missing): $f"; continue }
    $dstDir = Split-Path $f -Parent
    $remoteDir = "$remote/$dstDir" -replace '\\','/'
    # ensure remote dir
    $s = New-SSHSession -ComputerName 10.109.96.155 -Credential $cred -AcceptKey -Force
    Invoke-SSHCommand -SSHSession $s -Command "mkdir -p '$remoteDir'" | Out-Null
    Set-SCPItem -ComputerName 10.109.96.155 -Credential $cred -AcceptKey -Path $src -Destination $remoteDir -Force
    Remove-SSHSession -SSHSession $s | Out-Null
    "SYNCED: $f"
}
