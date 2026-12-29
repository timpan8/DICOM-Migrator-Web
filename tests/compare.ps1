# Reads the invented files with the engine of the Windows program. Changes nothing in its folder
param([string]$Engine, [string]$Work)
$ErrorActionPreference = 'Stop'
$cs = (Get-ChildItem -LiteralPath $Engine -Filter *.cs | Sort-Object Name | ForEach-Object { [IO.File]::ReadAllText($_.FullName) }) -join "`n"
Add-Type -TypeDefinition ($cs + "`n" + [IO.File]::ReadAllText("$PSScriptRoot\Compare.cs")) -CompilerOptions '-optimize+' -IgnoreWarnings -WarningAction SilentlyContinue
[Dm.Compare]::Files("$Work\odd", "$Work\odd.txt", $false); [Dm.Compare]::Files("$Work\odd", "$Work\odd-plain.txt", $true)
$known = New-Object Collections.Hashtable ([StringComparer]::Ordinal); ([IO.File]::ReadAllText("$Work\links.json") | ConvertFrom-Json) | ForEach-Object { $known[$_[0]] = $_[1] }
[Dm.Compare]::Texts("$Work\texts.txt", [string[]]([IO.File]::ReadAllText("$Work\names.json") | ConvertFrom-Json), $known)
$d = New-Object 'Collections.Generic.Dictionary[string,string]' ([StringComparer]::Ordinal); ([IO.File]::ReadAllText("$Work\clinics.json") | ConvertFrom-Json) | ForEach-Object { $d[$_[0]] = $_[1] }
[IO.File]::WriteAllText("$Work\scan.json", [Dm.Compare]::Scan("$Work\in", "$Work\ps", $d))
