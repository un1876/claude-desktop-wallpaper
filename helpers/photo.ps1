# The Windows side of the photo steps the plugin runs on macOS with osascript and sips.
#
# Runs in Windows PowerShell 5.1, which every Windows 10 and 11 has, with System.Drawing and Windows Forms.
# Usage (paths may use / or \):
#   photo.ps1 pick                              prints the chosen photo's path, or nothing
#   photo.ps1 prep <photo> <out.bmp> <out.jpg>  photo turned upright, at most 1600 px on its long side
#   photo.ps1 crop <in.bmp> <out.png> <x> <y> <w> <h>   that part of the picture, at most 800 px on its long side
#   photo.ps1 copy <from> <to>
#   photo.ps1 trash <file>...                   moves files to the Recycle Bin
#   photo.ps1 edge <msedge.exe> <profile> <url> <out.html>   prints the page Edge renders with no window
#   photo.ps1 window                            prints the Claude window's drawing area: <width> <height>
$ErrorActionPreference = 'Stop'
# no progress records: run with -NonInteractive they come out on stdout as CLIXML ahead of the answer (12-16, measured
# by the Windows session: "Preparing modules for first use.")
$ProgressPreference = 'SilentlyContinue'
# file names with non-ASCII characters reach the plugin intact
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Drawing

function Open-Image([string]$path) {
  # read through a copy in memory so the file is not left locked
  $bytes = [System.IO.File]::ReadAllBytes($path)
  $img = [System.Drawing.Image]::FromStream((New-Object System.IO.MemoryStream (, $bytes)))
  # photos from phones and cameras say which way is up in EXIF tag 0x0112
  if ($img.PropertyIdList -contains 0x0112) {
    $flip = switch ([int]$img.GetPropertyItem(0x0112).Value[0]) {
      2 { 'RotateNoneFlipX' } 3 { 'Rotate180FlipNone' } 4 { 'Rotate180FlipX' } 5 { 'Rotate90FlipX' }
      6 { 'Rotate90FlipNone' } 7 { 'Rotate270FlipX' } 8 { 'Rotate270FlipNone' } default { $null }
    }
    if ($flip) { $img.RotateFlip([System.Drawing.RotateFlipType]$flip) }
  }
  return $img
}

function Resize-Image($img, [int]$longest, [System.Drawing.Rectangle]$part) {
  $k = [Math]::Min(1.0, $longest / [Math]::Max($part.Width, $part.Height))
  $w = [Math]::Max(1, [int][Math]::Round($part.Width * $k))
  $h = [Math]::Max(1, [int][Math]::Round($part.Height * $k))
  $out = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($out)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $w, $h), $part, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Dispose()
  return $out
}

function Ensure-Folder([string]$file) {
  $dir = [System.IO.Path]::GetDirectoryName([System.IO.Path]::GetFullPath($file))
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
}

$a = @($args)
$cmd = $a[0]
switch ($cmd) {
  'pick' {
    Add-Type -AssemblyName System.Windows.Forms
    $dlg = New-Object System.Windows.Forms.OpenFileDialog
    $dlg.Title = 'Choose a photo for the background'
    $dlg.Filter = 'Photos|*.jpg;*.jpeg;*.png;*.bmp;*.gif;*.tif;*.tiff|All files|*.*'
    # Windows keeps a window opened by a background process behind the one in use, so the dialog gets an
    # owner that is shown, kept on top and invisible; a dialog owned by a topmost window is topmost too, and
    # the owner's taskbar button finds it if anything still covers it
    $owner = New-Object System.Windows.Forms.Form -Property @{
      Text = 'Choose a photo for the background'; TopMost = $true; ShowInTaskbar = $true; FormBorderStyle = 'None'
      StartPosition = 'CenterScreen'; Size = (New-Object System.Drawing.Size 1, 1); Opacity = 0
    }
    $owner.Show(); $owner.Activate()
    if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.FileName) }
    $owner.Close(); $owner.Dispose()
  }
  'prep' {
    $img = Open-Image $a[1]
    $all = New-Object System.Drawing.Rectangle 0, 0, $img.Width, $img.Height
    $small = Resize-Image $img 1600 $all
    Ensure-Folder $a[2]
    $small.Save($a[2], [System.Drawing.Imaging.ImageFormat]::Bmp)
    $jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
    $q = New-Object System.Drawing.Imaging.EncoderParameters 1
    $q.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), 90L
    $small.Save($a[3], $jpeg, $q)
    [Console]::Out.Write("$($small.Width) $($small.Height)")
    $small.Dispose(); $img.Dispose()
  }
  'crop' {
    $img = Open-Image $a[1]
    $x = [Math]::Max(0, [int]$a[3]); $y = [Math]::Max(0, [int]$a[4])
    $w = [Math]::Min($img.Width - $x, [int]$a[5]); $h = [Math]::Min($img.Height - $y, [int]$a[6])
    $part = Resize-Image $img 800 (New-Object System.Drawing.Rectangle $x, $y, $w, $h)
    Ensure-Folder $a[2]
    $part.Save($a[2], [System.Drawing.Imaging.ImageFormat]::Png)
    $part.Dispose(); $img.Dispose()
  }
  'copy' {
    Ensure-Folder $a[2]
    Copy-Item -LiteralPath $a[1] -Destination $a[2] -Force
  }
  'trash' {
    Add-Type -AssemblyName Microsoft.VisualBasic
    foreach ($f in $a[1..($a.Count - 1)]) {
      if (Test-Path -LiteralPath $f) {
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile((Resolve-Path -LiteralPath $f).Path, 'OnlyErrorDialogs', 'SendToRecycleBin')
      }
    }
  }
  'edge' {
    # Edge with no window, for helpers/convert.html: msedge.exe hands off to another process and returns at once, so
    # it is started here and waited for, its page written to a file (12-13, measured by the Windows session)
    $argsLine = '--headless=new --disable-gpu --no-first-run --no-default-browser-check --disable-extensions --disable-sync ' +
      "`"--user-data-dir=$($a[2])`" --allow-file-access-from-files --virtual-time-budget=60000 --dump-dom `"$($a[3])`""
    Ensure-Folder $a[4]
    $p = Start-Process -FilePath $a[1] -ArgumentList $argsLine -NoNewWindow -Wait -PassThru `
      -RedirectStandardOutput $a[4] -RedirectStandardError ($a[4] + '.err')
    if (Test-Path -LiteralPath $a[4]) { [Console]::Out.Write([System.IO.File]::ReadAllText($a[4], [System.Text.Encoding]::UTF8)) }
    if ($p.ExitCode -ne 0) { exit $p.ExitCode }
  }
  'window' {
    # the drawing area (client area) of the Claude app's largest window, for a wallpaper shaped to fit it
    Add-Type -Namespace Wallpaper -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool GetClientRect(System.IntPtr hWnd, out RECT rect);
[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
'@
    $best = $null
    foreach ($p in @(Get-Process -Name claude -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [System.IntPtr]::Zero })) {
      $r = New-Object Wallpaper.Win+RECT
      if ([Wallpaper.Win]::GetClientRect($p.MainWindowHandle, [ref]$r)) {
        $w = $r.Right - $r.Left; $h = $r.Bottom - $r.Top
        if ($w -gt 0 -and $h -gt 0 -and (-not $best -or $w * $h -gt $best[0] * $best[1])) { $best = @($w, $h) }
      }
    }
    if ($best) { [Console]::Out.Write("$($best[0]) $($best[1])") }
  }
  default { Write-Error "unknown command: $cmd"; exit 2 }
}
