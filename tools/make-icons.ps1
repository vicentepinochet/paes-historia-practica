# Genera los íconos de la app (PWA) en public/icons/.
# Uso (Windows PowerShell):  powershell -ExecutionPolicy Bypass -File tools/make-icons.ps1
# Diseño simple: cuadrado azul de la app con una "H" blanca y una franja dorada.
Add-Type -AssemblyName System.Drawing

$out = Join-Path $PSScriptRoot '..\public\icons'
New-Item -ItemType Directory -Force $out | Out-Null

function New-Icon([int]$size, [string]$name, [double]$padding) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAliasGridFit'
  $blue = [System.Drawing.Color]::FromArgb(255, 28, 143, 203)
  $gold = [System.Drawing.Color]::FromArgb(255, 230, 170, 60)
  $g.Clear($blue)

  # Zona segura: los íconos "maskable" se recortan en círculo, así que el dibujo va más adentro.
  $inner = $size * (1 - 2 * $padding)
  $off = $size * $padding

  $fontSize = [single]($inner * 0.62)
  $font = New-Object System.Drawing.Font 'Segoe UI', $fontSize, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
  $fmt = New-Object System.Drawing.StringFormat
  $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
  $rect = New-Object System.Drawing.RectangleF ([single]$off), ([single]($off - $inner * 0.06)), ([single]$inner), ([single]$inner)
  $g.DrawString('H', $font, [System.Drawing.Brushes]::White, $rect, $fmt)

  # Franja dorada bajo la letra.
  $barW = $inner * 0.46; $barH = [Math]::Max(2, $inner * 0.07)
  $barX = ($size - $barW) / 2; $barY = $off + $inner * 0.80
  $brush = New-Object System.Drawing.SolidBrush $gold
  $g.FillRectangle($brush, [single]$barX, [single]$barY, [single]$barW, [single]$barH)

  $bmp.Save((Join-Path $out $name), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

New-Icon 192 'icon-192.png' 0.12
New-Icon 512 'icon-512.png' 0.12
New-Icon 512 'icon-maskable-512.png' 0.22
New-Icon 180 'apple-touch-icon.png' 0.12
New-Icon 32 'favicon-32.png' 0.06
Get-ChildItem $out | Select-Object Name, Length
