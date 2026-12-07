$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$url = 'http://127.0.0.1:43871'
function Is-TraceLine {
 try { return ([Net.WebClient]::new().DownloadString("$url/__traceline")) -eq 'TraceLine/local/1' } catch { return $false }
}
if (!(Test-Path -LiteralPath (Join-Path $root 'dist/index.html'))) {throw 'TraceLine dist/index.html is missing.'}
if (!(Is-TraceLine)) {
 $node = Join-Path $PSScriptRoot 'runtime/node.exe'
 if (!(Test-Path -LiteralPath $node)) { $node = (Get-Command node.exe -ErrorAction Stop).Source }
 $script = Join-Path $PSScriptRoot 'server.mjs'
 $child = Start-Process -FilePath $node -ArgumentList ('"' + $script + '"') -WorkingDirectory $root -WindowStyle Hidden -PassThru
 for ($attempt=0; $attempt -lt 25; $attempt++) {
  if(Is-TraceLine){break}
  if($child.HasExited){break}
  Start-Sleep -Milliseconds 120
 }
 if(!(Is-TraceLine)){throw 'Cannot open TraceLine at fixed port 43871. Check the port and try again.'}
}
Start-Process $url