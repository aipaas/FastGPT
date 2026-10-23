param([string]$Src, [string]$RemoteDir)
$ErrorActionPreference = "Stop"
Import-Module Posh-SSH
$pass = ConvertTo-SecureString "Admin@123." -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential("ubuntu", $pass)
$s = New-SSHSession -ComputerName 10.109.96.155 -Credential $cred -AcceptKey -Force
Invoke-SSHCommand -SSHSession $s -Command "mkdir -p '$RemoteDir'" | Out-Null
Set-SCPItem -ComputerName 10.109.96.155 -Credential $cred -AcceptKey -Path $Src -Destination $RemoteDir -Force
Remove-SSHSession -SSHSession $s | Out-Null
"UPLOADED: $Src -> $RemoteDir"
