param([string]$Package, [switch]$CurrentPackage)
$ErrorActionPreference = 'Stop'
if ($CurrentPackage -and -not $Package) { throw '-CurrentPackage requires -Package.' }
$base = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$name = 'MacroRecorder-lifecycle-' + [guid]::NewGuid().ToString('N')
$root = Join-Path $base $name
if ([IO.Directory]::Exists($root)) { throw "Fixture already exists." }
[void][IO.Directory]::CreateDirectory($root)
$source = Join-Path $root 'payload'
$profile = Join-Path $root 'fresh profile'
$target = Join-Path $profile "Programs\Recorder's & Co [x]"
if ($Package -and -not $CurrentPackage) { $target = Join-Path $profile "Programs\Recorder's & Co" }
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MacroRecorder'
$registry = @{}
$classesRoot = 'HKCU:\Software\Classes'
$classes = @{}
$classes["$classesRoot\.mrmacro"] = @{ '' = 'Other.Handler'; other='keep' }
$classes["$classesRoot\.macro.json"] = @{ other='keep' }
$processChecks = [Collections.ArrayList]::new()
$running = @{ path=$null }
$oldLocalAppData = $env:LOCALAPPDATA
$repo = (Get-Item -LiteralPath $PSScriptRoot).Parent.Parent.FullName
function In-Fixture([string]$path) {
    if (-not [IO.Path]::GetFullPath($path).StartsWith($root + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw "Unexpected path: $path"
    }
}
function Check([bool]$value, [string]$label) {
    if (-not $value) { throw $label }
    Write-Output "PASS $label"
}
# Keep OS integration off the real desktop and registry. File copying/deletion is not mocked.
function New-Item([string]$Path,$ItemType,[switch]$Force) {
    if ($Path -eq $key) { return }
    if ($Path.StartsWith($classesRoot + '\')) {
        for ($pathPart = $Path; $pathPart -ne $classesRoot; $pathPart = $pathPart.Substring(0,$pathPart.LastIndexOf('\'))) {
            if (-not $classes.ContainsKey($pathPart)) { $classes[$pathPart] = @{} }
        }
        return
    }
    In-Fixture $Path
    Microsoft.PowerShell.Management\New-Item -ItemType $ItemType -Force:$Force -Path $Path
}
function Set-Item([string]$LiteralPath,[string]$Value) {
    if (-not $classes.ContainsKey($LiteralPath)) { throw "Unexpected registry set: $LiteralPath" }
    $classes[$LiteralPath][''] = $Value
}
function Set-ItemProperty([string]$Path,$Name,$Value) {
    if ($Path -ne $key) { throw "Unexpected registry write: $Path" }
    $registry[$Name] = $Value
}
function Get-Item([string]$LiteralPath,[switch]$Force) {
    if ($LiteralPath -eq $key) {
        $entry = [pscustomobject]@{ Store=$registry; SubKeyCount=0 }
        $entry | Add-Member ScriptProperty ValueCount { $this.Store.Count }
        $entry | Add-Member ScriptMethod GetValueNames { [string[]]$this.Store.Keys }
        return $entry
    }
    if ($classes.ContainsKey($LiteralPath)) {
        $entry = [pscustomobject]@{ Store=$classes[$LiteralPath]; All=$classes; Path=$LiteralPath }
        $entry | Add-Member ScriptMethod GetValue { param($n) $this.Store[$n] }
        $entry | Add-Member ScriptProperty ValueCount { $this.Store.Count }
        $entry | Add-Member ScriptProperty SubKeyCount {
            $prefix = $this.Path + '\'
            @($this.All.Keys | Where-Object { $_.StartsWith($prefix) }).Count
        }
        return $entry
    }
    if ($LiteralPath -like 'HKCU:*') { throw "Unexpected registry key: $LiteralPath" }
    Microsoft.PowerShell.Management\Get-Item -LiteralPath $LiteralPath -Force:$Force
}
function Get-ItemProperty([string]$LiteralPath,$ErrorAction) {
    if ($LiteralPath -eq $key) { return [pscustomobject]$registry }
    if ($LiteralPath -notlike 'HKCU:\Software\Classes\*') { throw "Unexpected registry read: $LiteralPath" }
}
function Remove-ItemProperty([string]$LiteralPath,[string]$Name) {
    if ($classes.ContainsKey($LiteralPath) -and $Name -eq '(default)') { $classes[$LiteralPath].Remove(''); return }
    if ($LiteralPath -ne $key) { throw "Unexpected registry removal: $LiteralPath" }
    $registry.Remove($Name)
}
function Remove-Item([string]$LiteralPath,[switch]$Force,[switch]$Recurse) {
    if ($LiteralPath -eq $key) { if ($registry.Count) { throw 'Key still contains values' }; return }
    if ($classes.ContainsKey($LiteralPath)) {
        if ($Recurse -or $classes[$LiteralPath].Count) { throw 'Removing unrelated registration' }
        $classes.Remove($LiteralPath)
        return
    }
    In-Fixture $LiteralPath
    Microsoft.PowerShell.Management\Remove-Item -LiteralPath $LiteralPath -Force:$Force -Recurse:$Recurse
}
function Test-Path([string]$LiteralPath,[string]$PathType='Any') {
    if ($classes.ContainsKey($LiteralPath)) { return $true }
    if ($LiteralPath -like 'HKCU:*' -or $LiteralPath.EndsWith('\Macro Recorder.lnk')) { return $false }
    In-Fixture $LiteralPath
    Microsoft.PowerShell.Management\Test-Path -LiteralPath $LiteralPath -PathType $PathType
}
function Get-Process($Name,$ErrorAction) { [void]$processChecks.Add($Name); if ($Name -ne 'MacroRecorder') { throw 'Unexpected process lookup' }; if ($running.path) { [pscustomobject]$running } }
function Stop-Process([switch]$Force) { process { if ($_) { throw 'Process termination is not allowed in this test' } } }
function New-Object { throw 'Shortcut/COM access is not allowed in this test' }
function Start-Process { throw 'Cannot launch an external process during uninstall' }
try {
    $env:LOCALAPPDATA = $profile
    [void][IO.Directory]::CreateDirectory($source)
    if ($Package) {
        $Package = (Get-Item -LiteralPath $Package).FullName
        & 7z x $Package "-o$source" -y -bd | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "7z exit $LASTEXITCODE" }
    } else {
        [IO.File]::WriteAllText((Join-Path $source 'MacroRecorder.exe'), 'fixture executable')
    }
    $setup = Join-Path $source 'setup.ps1'
    $template = Join-Path $repo 'scripts\setup-template.ps1'
    if (-not $Package) { [IO.File]::Copy($template, $setup, $true) }
    if ($CurrentPackage) {
        Check ([Convert]::ToBase64String([IO.File]::ReadAllBytes($setup)) -ceq [Convert]::ToBase64String([IO.File]::ReadAllBytes($template))) 'installer includes exact current setup template'
    }
    $resources = Join-Path $source 'resources'
    [void][IO.Directory]::CreateDirectory($resources)
    [IO.File]::WriteAllText((Join-Path $resources 'sample.bin'), 'v1')
    [IO.File]::WriteAllText((Join-Path $resources 'obsolete.bin'), 'old only')
    $sentinel = Join-Path $profile 'Programs\neighbor.txt'
    [void][IO.Directory]::CreateDirectory((Split-Path $sentinel))
    [IO.File]::WriteAllText($sentinel, 'outside install')
    $flags = @{ TargetDir=$target; Silent=$true; NoDesktopShortcut=$true; NoStartMenuShortcut=$true; NoAssociations=$true }
    & $setup @flags
    $exe = Join-Path $target 'MacroRecorder.exe'
    Check ((Get-FileHash -LiteralPath $exe).Hash -eq (Get-FileHash -LiteralPath (Join-Path $source 'MacroRecorder.exe')).Hash) 'fresh installation: executable matches payload'
    if ($Package) {
        $asar = 'resources\app.asar'
        Check ((Get-FileHash -LiteralPath (Join-Path $target $asar)).Hash -eq (Get-FileHash -LiteralPath (Join-Path $source $asar)).Hash) 'packaged desktop archive matches byte-for-byte'
    }
    Check ($registry.InstallLocation -eq $target -and $registry.QuietUninstallString.Contains($target)) 'registration names exact install path'
    $macroDir = Join-Path $profile 'MacroRecorder\Macros'
    [void][IO.Directory]::CreateDirectory($macroDir)
    $macro = Join-Path $macroDir 'Keep.macro.json'
    [IO.File]::Copy((Join-Path $repo 'tests\fixtures\exporters\native-json\source.macro.json'), $macro)
    $digest = (Get-FileHash -LiteralPath $macro).Hash
    $local = Join-Path $target 'resources\Keep.mrmacro'
    [IO.File]::WriteAllText($local, 'user-created in program directory')
    [IO.File]::WriteAllText((Join-Path $resources 'sample.bin'), 'v2')
    $manifest = Join-Path $target '.macrorecorder-installed-files'
    if ($CurrentPackage) {
        Check ([IO.File]::Exists($manifest)) 'fresh package installed with a file manifest'
    }
    if ($Package -and -not $CurrentPackage) {
        Check (-not [IO.File]::Exists($manifest)) 'original package installed without a new-format manifest'
        [IO.File]::Copy($template, $setup, $true)
    } else { [IO.File]::Delete((Join-Path $resources 'obsolete.bin')) }
    $flags.NoAssociations = $false
    & $setup @flags
    Check ($classes["$classesRoot\.mrmacro"][''] -eq 'Other.Handler' -and $classes["$classesRoot\.macro.json"][''] -eq 'MacroRecorder.MacroJson') 'registers available association, keeps existing default'
    Check (([IO.File]::ReadAllText((Join-Path $target 'resources\sample.bin'))) -eq 'v2') 'update replaced nested file'
    Check ((Get-FileHash -LiteralPath $macro).Hash -eq $digest) "update preserved macro SHA256=$digest"
    $uninstall = Join-Path $target 'uninstall.ps1'
    Check ([IO.File]::Exists($manifest)) 'updated installation owns a file manifest'
    $validManifest = [IO.File]::ReadAllBytes($manifest)
    [IO.File]::AppendAllText($manifest, '..\neighbor.txt' + [Environment]::NewLine)
    $rejected = $false
    try { & $uninstall -Silent } catch { if ($_.Exception.Message -notlike '*Invalid installed file*') { throw }; $rejected = $true }
    Check ($rejected -and $processChecks.Count -eq 0 -and [IO.File]::Exists($exe) -and [IO.File]::Exists((Join-Path $target 'resources\sample.bin')) -and $registry.Count -gt 0) 'bad final manifest entry refused before file deletion, process lookup or unregister'
    [IO.File]::WriteAllBytes($manifest, $validManifest)
    $running.path = $exe
    $refused = $false
    try { & $uninstall -Silent } catch { if ($_.Exception.Message -notlike '*close Macro Recorder*') { throw }; $refused = $true }
    Check ($refused -and [IO.File]::Exists($exe) -and $registry.Count -gt 0) 'asks to save and close the running app without removing anything'
    $running.path = Join-Path $root 'another copy\MacroRecorder.exe'
    & $uninstall -Silent
    Check (-not [IO.File]::Exists($exe) -and -not [IO.File]::Exists($uninstall)) 'uninstall removed executable and uninstaller'
    Check (-not [IO.File]::Exists((Join-Path $target 'resources\obsolete.bin'))) 'uninstall removed file owned by older version'
    Check ($registry.Count -eq 0) 'uninstall cleared simulated registration'
    Check ($classes.Count -eq 2 -and $classes["$classesRoot\.mrmacro"][''] -eq 'Other.Handler' -and
        $classes["$classesRoot\.macro.json"]['other'] -eq 'keep' -and -not $classes["$classesRoot\.macro.json"].ContainsKey('')) 'uninstall removed only owned association values'
    Check ((Get-FileHash -LiteralPath $macro).Hash -eq $digest) "uninstall preserved macro SHA256=$digest"
    Check (([IO.File]::ReadAllText($local) -eq 'user-created in program directory') -and ([IO.File]::ReadAllText($sentinel) -eq 'outside install')) 'uninstall preserved unknown file and adjacent sentinel'
    $left = @(Get-ChildItem -LiteralPath $target -File -Recurse -Force)
    Check ($left.Count -eq 1 -and $left[0].FullName -eq $local) 'only unknown user file remained in install directory'
    [IO.File]::Delete($local)
    & $setup @flags
    & $uninstall -Silent
    Check (-not [IO.Directory]::Exists($target)) 'clean uninstall removed empty installation directory'
    Write-Output "PowerShell $($PSVersionTable.PSVersion); package=$([bool]$Package); OS integration simulated."
} finally {
    $env:LOCALAPPDATA = $oldLocalAppData
    $resolved = (Get-Item -LiteralPath $root -Force).FullName
    if ($resolved -eq (Join-Path $base $name) -and $name -match '^MacroRecorder-lifecycle-[a-f0-9]{32}$') {
        Microsoft.PowerShell.Management\Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
