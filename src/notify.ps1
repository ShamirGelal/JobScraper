$ErrorActionPreference = "Stop"
$title = $env:RADAR_TITLE
$body = $env:RADAR_BODY
$url = $env:RADAR_LINK
if ($url -and ([Uri]$url).Scheme -ne 'https') { throw "Only HTTPS application links are supported" }

try {
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] > $null
    $appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
    $sender = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
    if ($sender.Setting.ToString() -ne 'Enabled') { throw "Notifications are disabled" }
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml('<toast><visual><binding template="ToastGeneric"><text/><text/></binding></visual></toast>')
    if ($url) {
        $xml.DocumentElement.SetAttribute('activationType','protocol')
        $xml.DocumentElement.SetAttribute('launch',$url)
    }
    $nodes = $xml.GetElementsByTagName('text')
    $nodes.Item(0).InnerText = $title
    $nodes.Item(1).InnerText = $body
    $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
    $sender.Show($toast)
    Write-Output 'Windows notification'
    exit 0
} catch {
    # Unpackaged PowerShell sessions can lack access to the Windows toast service.
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    if (-not [System.Windows.Forms.SystemInformation]::UserInteractive) { throw "No interactive desktop" }
    $window = New-Object System.Windows.Forms.Form
    $window.Text = "Internship Radar"
    $window.TopMost = $true
    $window.ShowInTaskbar = $false
    $window.BackColor = [Drawing.Color]::FromArgb(19,47,51)
    $window.ForeColor = [Drawing.Color]::White
    $window.FormBorderStyle = 'FixedToolWindow'
    $window.StartPosition = 'Manual'
    $window.ClientSize = [Drawing.Size]::new(416,158)
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $window.Location = [Drawing.Point]::new(($area.Right - $window.Width - 18),($area.Bottom - $window.Height - 18))
    function Add-RadarText([string]$value, [int]$top, [int]$height, [int]$size) {
        $line = New-Object System.Windows.Forms.Label
        $line.UseMnemonic = $false
        $line.Text = $value
        $line.AutoEllipsis = $true
        $line.Font = [Drawing.Font]::new('Segoe UI', $size)
        $line.SetBounds(16,$top,384,$height)
        $window.Controls.Add($line)
        return $line
    }
    $headline = Add-RadarText $title 10 48 12
    $description = Add-RadarText $body 62 54 10
    $caption = if ($url) { "Open posting  >" } else { "Dismiss" }
    $action = Add-RadarText $caption 123 28 10
    $action.ForeColor = [Drawing.Color]::Aquamarine
    $action.Cursor = [System.Windows.Forms.Cursors]::Hand
    $action.Add_Click({
        if ($url) { Start-Process -FilePath $url }
        $window.Close()
    })
    $timer = New-Object System.Windows.Forms.Timer
    $timer.Interval = if ($url) { 12000 } else { 5000 }
    $timer.Add_Tick({ $window.Close() })
    $timer.Start()
    [System.Windows.Forms.Application]::Run($window)
    $timer.Dispose()
    $window.Dispose()
    Write-Output 'Desktop popup'
}
