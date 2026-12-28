$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:8765/")
try {
    $listener.Start()
    Write-Host ""
    Write-Host "Gravity Simulator test server is running."
    Write-Host "Open: http://127.0.0.1:8765/wasm/test-drive.html"
    Write-Host "Serving only from: $root"
    Write-Host "Press Ctrl+C or close this window to stop."
    Write-Host ""
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        try {
            $relative = [System.Uri]::UnescapeDataString($context.Request.Url.AbsolutePath.TrimStart('/'))
            if ([string]::IsNullOrWhiteSpace($relative)) { $relative = "index.html" }
            $relative = $relative.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
            $file = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
            $prefix = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
            if (-not ($file.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase) -or
                      $file.Equals($root, [System.StringComparison]::OrdinalIgnoreCase))) {
                $context.Response.StatusCode = 403
                $context.Response.Close()
                continue
            }
            if (-not [System.IO.File]::Exists($file)) {
                $context.Response.StatusCode = 404
                $bytes = [System.Text.Encoding]::UTF8.GetBytes("Not found")
                $context.Response.ContentType = "text/plain; charset=utf-8"
                $context.Response.ContentLength64 = $bytes.Length
                $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
                $context.Response.Close()
                continue
            }
            $extension = [System.IO.Path]::GetExtension($file).ToLowerInvariant()
            $contentType = switch ($extension) {
                ".html" { "text/html; charset=utf-8" }
                ".js"   { "text/javascript; charset=utf-8" }
                ".wasm" { "application/wasm" }
                ".json" { "application/json; charset=utf-8" }
                ".css"  { "text/css; charset=utf-8" }
                ".txt"  { "text/plain; charset=utf-8" }
                default { "application/octet-stream" }
            }
            $bytes = [System.IO.File]::ReadAllBytes($file)
            $context.Response.StatusCode = 200
            $context.Response.ContentType = $contentType
            $context.Response.Headers.Add("Cache-Control", "no-store")
            $context.Response.ContentLength64 = $bytes.Length
            if ($context.Request.HttpMethod -ne "HEAD") {
                $context.Response.OutputStream.Write($bytes, 0, $bytes.Length)
            }
            $context.Response.Close()
        }
        catch {
            try {
                $context.Response.StatusCode = 500
                $context.Response.Close()
            } catch {}
        }
    }
}
finally {
    if ($listener.IsListening) { $listener.Stop() }
    $listener.Close()
}
