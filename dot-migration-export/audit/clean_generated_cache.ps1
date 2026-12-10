# 仅清理迁移目录中本次验证生成的Python编译缓存。
$exportRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$expectedRoot = Join-Path (Split-Path -Parent $exportRoot) 'dot-migration-export'
if ($exportRoot -ne $expectedRoot) { throw 'Unexpected export directory' }
$cacheFolders = @(Get-ChildItem -LiteralPath (Join-Path $exportRoot 'algorithms') -Directory -Recurse -Filter '__pycache__')
foreach ($folder in $cacheFolders) {
    $resolvedCache = (Resolve-Path -LiteralPath $folder.FullName).Path
    if (-not $resolvedCache.StartsWith($exportRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Cache target outside export root' }
    Remove-Item -LiteralPath $resolvedCache -Recurse -Force
}
Write-Output ('Removed export-only Python cache folders: ' + $cacheFolders.Count)
