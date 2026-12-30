param(
    [ValidateRange(0,65535)][int]$Port = 0,
    [switch]$LaunchBrowser
)

$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $Port)

function Send-Response {
    param(
        [System.IO.Stream]$Stream,
        [int]$StatusCode,
        [string]$StatusText,
        [string]$ContentType,
        [byte[]]$Body,
        [string]$Method
    )
    $crlf = [string][char]13 + [char]10
    $header = "HTTP/1.1 $StatusCode $StatusText" + $crlf +
        "Content-Type: $ContentType" + $crlf +
        "Content-Length: $($Body.Length)" + $crlf +
        "Cache-Control: no-store" + $crlf +
        "X-Content-Type-Options: nosniff" + $crlf +
        "Cross-Origin-Opener-Policy: same-origin" + $crlf +
        "Cross-Origin-Embedder-Policy: credentialless" + $crlf +
        "Connection: close" + $crlf + $crlf
    $headerBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
    $Stream.Write($headerBytes, 0, $headerBytes.Length)
    if ($Method -ne "HEAD" -and $Body.Length -gt 0) {
        $Stream.Write($Body, 0, $Body.Length)
    }
    $Stream.Flush()
}

try {
    $listener.Start()
    $boundPort = [int]$listener.LocalEndpoint.Port
    $url = "http://127.0.0.1:$boundPort/wasm/test-drive.html"
    Write-Host ""
    Write-Host "Gravity Simulator test server is running."
    Write-Host "Open: $url"
    Write-Host "Serving only from: $root"
    Write-Host "Bound to loopback only. Press Ctrl+C or close this window to stop."
    Write-Host ""
    if ($LaunchBrowser) { Start-Process $url }
    while ($true) {
        $client = $listener.AcceptTcpClient()
        $stream = $client.GetStream()
        $reader = [System.IO.StreamReader]::new(
            $stream, [System.Text.Encoding]::ASCII, $false, 1024, $true
        )
        $method = "GET"
        try {
            $requestLine = $reader.ReadLine()
            if ($null -eq $requestLine) { continue }
            $parts = $requestLine.Split(' ')
            if ($parts.Length -lt 2) {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Bad request")
                Send-Response $stream 400 "Bad Request" "text/plain; charset=utf-8" $body $method
                continue
            }
            $method = $parts[0].ToUpperInvariant()
            $requestPath = ($parts[1] -split '\?')[0]
            $relative = [System.Uri]::UnescapeDataString($requestPath.TrimStart('/'))
            $relative = $relative.Replace('/', [System.IO.Path]::DirectorySeparatorChar)
            $file = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
            $prefix = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) +
                [System.IO.Path]::DirectorySeparatorChar
            if (-not ($file.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase) -or
                      $file.Equals($root, [System.StringComparison]::OrdinalIgnoreCase))) {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Forbidden")
                Send-Response $stream 403 "Forbidden" "text/plain; charset=utf-8" $body $method
                continue
            }
            if ($method -notin @("GET", "HEAD")) {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Method not allowed")
                Send-Response $stream 405 "Method Not Allowed" "text/plain; charset=utf-8" $body $method
                continue
            }
            if (-not [System.IO.File]::Exists($file)) {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Not found")
                Send-Response $stream 404 "Not Found" "text/plain; charset=utf-8" $body $method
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
            $body = [System.IO.File]::ReadAllBytes($file)
            Send-Response $stream 200 "OK" $contentType $body $method
        }
        catch {
            try {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Internal server error")
                Send-Response $stream 500 "Internal Server Error" "text/plain; charset=utf-8" $body $method
            } catch {}
        }
        finally {
            $reader.Dispose()
            $stream.Dispose()
            $client.Close()
        }
    }
}
finally {
    $listener.Stop()
}
