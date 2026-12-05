# ZotBridge for Windows: runs the ZotBridge server in the background, with an
# icon next to the clock (right-click: Status, Open ZotBridge, Run on start, Quit).
#
#   ZotBridge-tray.ps1                 start ZotBridge and open its page
#   ZotBridge-tray.ps1 -Background     start ZotBridge without opening its page (used at Windows start)
#   ZotBridge-tray.ps1 -Autostart on   start ZotBridge with Windows (off: stop doing it), then exit
param(
  [ValidateSet("", "on", "off")][string]$Autostart = "",
  [switch]$Background
)

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$link = Join-Path ([Environment]::GetFolderPath("Startup")) "ZotBridge.lnk"
$port = if ($env:ZB_PORT) { $env:ZB_PORT } else { "8787" }
$setupUrl = "http://localhost:$port/setup"
$statusUrl = "http://localhost:$port/setup/status"

function Set-Autostart([bool]$on) {
  if ($on) {
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($link)
    $shortcut.TargetPath = (Get-Command powershell.exe).Source
    $shortcut.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$here\ZotBridge-tray.ps1`" -Background"
    $shortcut.WorkingDirectory = $here
    $shortcut.IconLocation = "$here\zotbridge.ico"
    $shortcut.WindowStyle = 7
    $shortcut.Description = "ZotBridge: free file sync for Zotero"
    $shortcut.Save()
  } elseif (Test-Path -LiteralPath $link) {
    Remove-Item -LiteralPath $link
  }
}

if ($Autostart) {
  Set-Autostart ($Autostart -eq "on")
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Installed version: ZotBridge.exe (Node.js inside). From the source code: node + zotbridge-local.mjs.
$exe = Join-Path $here "ZotBridge.exe"
$node = Get-Command node.exe -ErrorAction SilentlyContinue
if (-not (Test-Path -LiteralPath $exe) -and -not $node) {
  [void][System.Windows.Forms.MessageBox]::Show(
    "ZotBridge needs Node.js (free). Install the LTS version from nodejs.org, then start ZotBridge again.", "ZotBridge")
  Start-Process "https://nodejs.org"
  exit 1
}

# The version of this copy of ZotBridge.
$mine = try {
  if (Test-Path -LiteralPath $exe) { (& $exe --version | Out-String).Trim() }
  else { (& $node.Source "$here\zotbridge-local.mjs" --version | Out-String).Trim() }
} catch { "" }

# The version of a ZotBridge already answering on the port ("" if none, "an older version" if it can't say).
function Get-RunningVersion {
  try {
    (Invoke-RestMethod -Uri "http://localhost:$port/zb/version" -TimeoutSec 2).version
  } catch {
    if ($_.Exception.Response) { "an older version" } else { "" }
  }
}

# Stops every other ZotBridge: icons, servers, and copies started from the source code.
function Stop-OtherZotBridge {
  Get-CimInstance Win32_Process | Where-Object {
    $_.ProcessId -ne $PID -and (
      $_.CommandLine -like '*ZotBridge-tray.ps1*' -or $_.Name -eq 'ZotBridge.exe' -or $_.CommandLine -like '*zotbridge-local.mjs*')
  } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Milliseconds 1500
}

# One ZotBridge at a time. If another one runs: same version, just open its page;
# another version (for example after an update), replace it with this one.
$first = $false
$mutex = New-Object System.Threading.Mutex($true, "Local\ZotBridgeTray", [ref]$first)
$running = Get-RunningVersion
if (-not $first -or $running) {
  if ($running -and $running -eq $mine) {
    if (-not $Background) { Start-Process $setupUrl }
    exit 0
  }
  # At Windows start, never fight another copy: let it run.
  if ($Background) { exit 0 }
  $other = if ($running) { "ZotBridge $running" } else { "Another ZotBridge" }
  $replace = ([System.Windows.Forms.MessageBox]::Show(
      "$other is already running.`n`nReplace it with ZotBridge $mine?", "ZotBridge",
      [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Question) -eq "Yes")
  if (-not $replace) {
    Start-Process $setupUrl
    exit 0
  }
  Stop-OtherZotBridge
  if (-not $first) {
    try { $first = $mutex.WaitOne(5000) } catch [System.Threading.AbandonedMutexException] { $first = $true }
  }
}

# The server, without a window. Its messages go to zotbridge-data\log.txt.
$dataDir = Join-Path $here "zotbridge-data"
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$env:ZB_OPEN = "0"
$env:ZB_DEBUG = "0"
$env:ZB_LOG_FILE = Join-Path $dataDir "log.txt"
$script:server = $null
function Start-Server {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  if (Test-Path -LiteralPath $exe) {
    $info.FileName = $exe
  } else {
    $info.FileName = $node.Source
    $info.Arguments = "`"$here\zotbridge-local.mjs`""
  }
  $info.WorkingDirectory = $here
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $script:server = [System.Diagnostics.Process]::Start($info)
}
Start-Server

# The icon next to the clock.
$script:icon = New-Object System.Windows.Forms.NotifyIcon
$script:icon.Icon = New-Object System.Drawing.Icon (Join-Path $here "zotbridge.ico")
$script:icon.Text = "ZotBridge $mine is running"
$script:icon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$status = New-Object System.Windows.Forms.ToolStripMenuItem("Status")
$status.Font = New-Object System.Drawing.Font($status.Font, [System.Drawing.FontStyle]::Bold)
$status.add_Click({ Start-Process $statusUrl })
$open = New-Object System.Windows.Forms.ToolStripMenuItem("Open ZotBridge")
$open.add_Click({ Start-Process $setupUrl })
$script:auto = New-Object System.Windows.Forms.ToolStripMenuItem("Run on start")
$script:auto.add_Click({
  Set-Autostart (-not (Test-Path -LiteralPath $link))
  $script:auto.Checked = Test-Path -LiteralPath $link
})
$quit = New-Object System.Windows.Forms.ToolStripMenuItem("Quit ZotBridge")
$quit.add_Click({
  $script:timer.Stop()
  if ($script:server -and -not $script:server.HasExited) { $script:server.Kill() }
  $script:icon.Visible = $false
  $script:icon.Dispose()
  [System.Windows.Forms.Application]::Exit()
})
[void]$menu.Items.Add($status)
[void]$menu.Items.Add($open)
[void]$menu.Items.Add($script:auto)
[void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
[void]$menu.Items.Add($quit)
# "Run on start" can also change from the ZotBridge page: read it each time the menu opens.
$menu.add_Opening({ $script:auto.Checked = Test-Path -LiteralPath $link })
$script:icon.ContextMenuStrip = $menu
$script:icon.add_MouseDoubleClick({ Start-Process $statusUrl })

# If the server stops by itself, start it again (3 times at most).
$script:restarts = 0
$script:timer = New-Object System.Windows.Forms.Timer
$script:timer.Interval = 3000
$script:timer.add_Tick({
  if ($script:server.HasExited) {
    if ($script:restarts -lt 3) {
      $script:restarts++
      Start-Server
    } else {
      $script:timer.Stop()
      $script:icon.Text = "ZotBridge stopped"
      $script:icon.ShowBalloonTip(8000, "ZotBridge stopped", "Another program may be using port $port, or see zotbridge-data\log.txt. Restart your computer, then start ZotBridge again.", [System.Windows.Forms.ToolTipIcon]::Warning)
    }
  }
})
$script:timer.Start()

if (-not $Background) {
  Start-Sleep -Milliseconds 1500
  Start-Process $setupUrl
  $script:icon.ShowBalloonTip(6000, "ZotBridge $mine is running", "Find it here, next to the clock. Right-click for more.", [System.Windows.Forms.ToolTipIcon]::Info)
}

[System.Windows.Forms.Application]::Run()
$mutex.ReleaseMutex()
