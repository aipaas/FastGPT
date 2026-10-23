param(
    [Parameter(Mandatory=$true)][string]$Cmd,
    [string]$Host_ = "10.109.96.155",
    [string]$User = "ubuntu"
)
$ErrorActionPreference = "Stop"
Import-Module Posh-SSH
$pass = ConvertTo-SecureString "Admin@123." -AsPlainText -Force
$cred = New-Object System.Management.Automation.PSCredential($User, $pass)
$session = New-SSHSession -ComputerName $Host_ -Credential $cred -AcceptKey -Force
$res = Invoke-SSHCommand -SSHSession $session -Command $Cmd -TimeOut 300
"EXIT=$($res.ExitStatus)"
$res.Output
if ($res.Error) { "STDERR:"; $res.Error }
Remove-SSHSession -SSHSession $session | Out-Null
