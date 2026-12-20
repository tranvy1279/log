param(
  [string]$OutPath = (Join-Path $PSScriptRoot "app.ico")
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing

function New-PulseIconPngBytes {
  param([int]$Size)

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)

  $pad = [Math]::Max(1, [int]([Math]::Round($Size * 0.06)))
  $boxSize = $Size - ($pad * 2)
  $radius = [Math]::Max(2, [int]([Math]::Round($Size * 0.22)))

  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $radius * 2
  $path.AddArc($pad, $pad, $d, $d, 180, 90)
  $path.AddArc($pad + $boxSize - $d, $pad, $d, $d, 270, 90)
  $path.AddArc($pad + $boxSize - $d, $pad + $boxSize - $d, $d, $d, 0, 90)
  $path.AddArc($pad, $pad + $boxSize - $d, $d, $d, 90, 90)
  $path.CloseFigure()

  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    (New-Object System.Drawing.Point(0, 0)),
    (New-Object System.Drawing.Point($Size, $Size)),
    [System.Drawing.Color]::FromArgb(255, 15, 25, 42),
    [System.Drawing.Color]::FromArgb(255, 11, 16, 27)
  )
  $g.FillPath($bgBrush, $path)

  $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(220, 56, 189, 248), [Math]::Max(1, $Size * 0.04))
  $g.DrawPath($borderPen, $path)

  $pulsePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 56, 189, 248), [Math]::Max(1.6, $Size * 0.1))
  $pulsePen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pulsePen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
  $pulsePen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

  $pts = [System.Drawing.PointF[]]@(
    (New-Object System.Drawing.PointF(($Size * 0.16), ($Size * 0.52))),
    (New-Object System.Drawing.PointF(($Size * 0.30), ($Size * 0.52))),
    (New-Object System.Drawing.PointF(($Size * 0.40), ($Size * 0.24))),
    (New-Object System.Drawing.PointF(($Size * 0.53), ($Size * 0.78))),
    (New-Object System.Drawing.PointF(($Size * 0.65), ($Size * 0.40))),
    (New-Object System.Drawing.PointF(($Size * 0.73), ($Size * 0.52))),
    (New-Object System.Drawing.PointF(($Size * 0.84), ($Size * 0.52)))
  )
  $g.DrawLines($pulsePen, $pts)

  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bytes = $ms.ToArray()

  $ms.Dispose()
  $pulsePen.Dispose()
  $borderPen.Dispose()
  $bgBrush.Dispose()
  $path.Dispose()
  $g.Dispose()
  $bmp.Dispose()

  return ,$bytes
}

$sizes = @(16, 32, 48, 64)
$images = @()
foreach ($s in $sizes) {
  $images += ,@($s, (New-PulseIconPngBytes -Size $s))
}

$fs = New-Object System.IO.FileStream($OutPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($fs)

# ICONDIR header: reserved=0, type=1 (icon), count
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$images.Count)

$offset = 6 + (16 * $images.Count)
foreach ($item in $images) {
  $sz = [int]$item[0]
  $data = [byte[]]$item[1]
  $bw.Write([Byte]($(if ($sz -ge 256) { 0 } else { $sz })))
  $bw.Write([Byte]($(if ($sz -ge 256) { 0 } else { $sz })))
  $bw.Write([Byte]0)
  $bw.Write([Byte]0)
  $bw.Write([UInt16]1)
  $bw.Write([UInt16]32)
  $bw.Write([UInt32]$data.Length)
  $bw.Write([UInt32]$offset)
  $offset += $data.Length
}

foreach ($item in $images) {
  $data = [byte[]]$item[1]
  $bw.Write($data)
}

$bw.Flush()
$bw.Dispose()
$fs.Dispose()

Write-Output "Generated icon: $OutPath"
