<#
.SYNOPSIS
    Macro Recorder Windows Installer Payload Script.
    Installs Macro Recorder to LocalAppData\Programs\MacroRecorder,
    creates Start Menu and Desktop shortcuts, registers file associations,
    and creates Windows Add/Remove Programs uninstall entry.
#>
param(
    [string]$TargetDir = "$env:LOCALAPPDATA\Programs\MacroRecorder",
    [switch]$NoDesktopShortcut,
    [switch]$NoStartMenuShortcut,
    [switch]$NoAssociations,
    [switch]$Silent
)

$ErrorActionPreference = 'Stop'

function Write-SetupLog([string]$msg) {
    if (-not $Silent) {
        Write-Host "[SETUP] $msg" -ForegroundColor Cyan
    }
}

Write-SetupLog "Installing Macro Recorder to $TargetDir..."

$TargetDir = [IO.Path]::GetFullPath($TargetDir).TrimEnd('\')
$dataDir = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'MacroRecorder'))
if (-not [IO.Path]::GetFileName($TargetDir) -or $TargetDir.EndsWith(':') -or
    $TargetDir -eq $dataDir -or $dataDir.StartsWith($TargetDir + '\', [StringComparison]::OrdinalIgnoreCase) -or
    $TargetDir.StartsWith($dataDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "The application and user library need separate directories."
}
if (-not (Test-Path -LiteralPath $TargetDir)) {
    New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
}
$sourceDir = $PSScriptRoot
$manifestName = '.macrorecorder-installed-files'
$manifestPath = Join-Path $TargetDir $manifestName
$previousFiles = if (Test-Path -LiteralPath $manifestPath -PathType Leaf) { [IO.File]::ReadAllLines($manifestPath) }

$excludeList = @('setup.ps1', 'setup.cmd', 'installer-config.txt')
$payload = @(Get-ChildItem -LiteralPath $sourceDir -Force | Where-Object { $excludeList -notcontains $_.Name })
if (-not (Test-Path -LiteralPath (Join-Path $sourceDir 'MacroRecorder.exe') -PathType Leaf)) {
    throw 'MacroRecorder.exe is missing from the installer payload.'
}
$ownedFiles = @(foreach ($item in $payload) {
    if ($item.PSIsContainer) {
        Get-ChildItem -LiteralPath $item.FullName -File -Force -Recurse | ForEach-Object {
            $_.FullName.Substring($sourceDir.Length + 1)
        }
    } else { $item.Name }
})
foreach ($item in $payload) {
    Copy-Item -LiteralPath $item.FullName -Destination $TargetDir -Recurse -Force
}

$exePath = Join-Path $TargetDir 'MacroRecorder.exe'
$iconPath = Join-Path $TargetDir 'resources\icon.ico'
if (-not (Test-Path $iconPath)) {
    $iconPath = $exePath
}

# 1. Start Menu Shortcut
if (-not $NoStartMenuShortcut) {
    $startMenuDir = [System.Environment]::GetFolderPath('Programs')
    $shortcutPath = Join-Path $startMenuDir 'Macro Recorder.lnk'
    $wsh = New-Object -ComObject WScript.Shell
    $shortcut = $wsh.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $exePath
    $shortcut.WorkingDirectory = $TargetDir
    $shortcut.Description = "Macro Recorder - High-precision input recording and playback"
    $shortcut.IconLocation = "$iconPath,0"
    $shortcut.Save()
    Write-SetupLog "Created Start Menu shortcut: $shortcutPath"
}

# 2. Desktop Shortcut
if (-not $NoDesktopShortcut) {
    $desktopDir = [System.Environment]::GetFolderPath('Desktop')
    $shortcutPath = Join-Path $desktopDir 'Macro Recorder.lnk'
    $wsh = New-Object -ComObject WScript.Shell
    $shortcut = $wsh.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $exePath
    $shortcut.WorkingDirectory = $TargetDir
    $shortcut.Description = "Macro Recorder - High-precision input recording and playback"
    $shortcut.IconLocation = "$iconPath,0"
    $shortcut.Save()
    Write-SetupLog "Created Desktop shortcut: $shortcutPath"
}

# 3. Register File Associations (.mrmacro, .macro.json)
if (-not $NoAssociations) {
    $classesRoot = "HKCU:\Software\Classes"

    function Set-ClassDefault($path, $value, [switch]$KeepExisting) {
        if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
        $entry = Get-Item -LiteralPath $path
        if (-not $KeepExisting -or -not $entry.GetValue('')) { Set-Item -LiteralPath $path -Value $value }
    }
    foreach ($pair in @(@('.mrmacro', 'MacroRecorder.Package', 'Macro Recorder Package'),
                        @('.macro.json', 'MacroRecorder.MacroJson', 'Macro Recorder JSON Macro'))) {
        Set-ClassDefault "$classesRoot\$($pair[0])" $pair[1] -KeepExisting
        $type = "$classesRoot\$($pair[1])"
        Set-ClassDefault $type $pair[2]
        Set-ClassDefault "$type\DefaultIcon" "$iconPath,0"
        Set-ClassDefault "$type\shell\open\command" ('"{0}" "%1"' -f $exePath)
    }

    Write-SetupLog "Registered file associations for .mrmacro and .macro.json"
}

# 4. Generate Uninstaller Script
$uninstallerPath = Join-Path $TargetDir 'uninstall.ps1'
$uninstallerScript = @'
param([switch]$PurgeData, [switch]$Silent)

$ErrorActionPreference = 'Stop'
$TargetDir = (Get-Item -LiteralPath $PSScriptRoot).FullName
$exePath = Join-Path $TargetDir 'MacroRecorder.exe'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MacroRecorder'
$registered = Get-ItemProperty -LiteralPath $uninstallKey -ErrorAction SilentlyContinue
$ownsRegistration = $null -ne $registered -and $registered.InstallLocation -eq $TargetDir

# Delete only files shipped with this copy. Leave user files, even inside the program directory.
$manifest = Join-Path $TargetDir '.macrorecorder-installed-files'
$files = [IO.File]::ReadAllLines($manifest)
if ((Get-Item -LiteralPath $TargetDir).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "Refusing to uninstall through a directory link: $TargetDir"
}
$directories = @{}
$checkedFiles = @(foreach ($relative in $files) {
    if (-not $relative -or [IO.Path]::IsPathRooted($relative) -or $relative.Contains(':') -or
        $relative -match '(^|[\\/])\.{1,2}([\\/]|$)') { throw "Invalid installed file: $relative" }
    $file = [IO.Path]::GetFullPath((Join-Path $TargetDir $relative))
    $parent = [IO.Path]::GetDirectoryName($file)
    while ($parent -ne $TargetDir) {
        if (-not $parent -or -not $parent.StartsWith($TargetDir + '\', [StringComparison]::OrdinalIgnoreCase)) {
            throw "Invalid installed file: $relative"
        }
        if (Test-Path -LiteralPath $parent) {
            if ((Get-Item -Force -LiteralPath $parent).Attributes -band [IO.FileAttributes]::ReparsePoint) {
                throw "Refusing to remove files through a link: $parent"
            }
            $directories[$parent] = $true
        }
        $parent = [IO.Path]::GetDirectoryName($parent)
    }
    if (Test-Path -LiteralPath $file) {
        $item = Get-Item -LiteralPath $file -Force
        if ($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Installed path changed type: $relative"
        }
        $file
    }
})
if (Get-Process -Name MacroRecorder -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exePath }) {
    throw 'Save your macro and close Macro Recorder before uninstalling.'
}

foreach ($file in $checkedFiles) { Remove-Item -LiteralPath $file -Force }
foreach ($dir in ($directories.Keys | Sort-Object Length -Descending)) {
    if (-not [IO.Directory]::GetFileSystemEntries($dir).Length) { [IO.Directory]::Delete($dir) }
}

if ($ownsRegistration) {
    foreach ($folder in @('Programs', 'Desktop')) {
        $link = Join-Path ([Environment]::GetFolderPath($folder)) 'Macro Recorder.lnk'
        if (Test-Path -LiteralPath $link) {
            $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($link)
            if ($shortcut.TargetPath -eq $exePath) { Remove-Item -LiteralPath $link -Force }
        }
    }
    function Clear-ClassDefault($path, $expected) {
        if (-not (Test-Path -LiteralPath $path)) { return }
        $entry = Get-Item -LiteralPath $path
        if ($null -ne $expected -and $entry.GetValue('') -eq $expected) {
            Remove-ItemProperty -LiteralPath $path -Name '(default)'
        }
        if ($entry.SubKeyCount -eq 0 -and $entry.ValueCount -eq 0) { Remove-Item -LiteralPath $path }
    }
    foreach ($pair in @(@('.mrmacro', 'MacroRecorder.Package', 'Macro Recorder Package'),
                        @('.macro.json', 'MacroRecorder.MacroJson', 'Macro Recorder JSON Macro'))) {
        $type = "HKCU:\Software\Classes\$($pair[1])"
        $command = "$type\shell\open\command"
        $expected = '"{0}" "%1"' -f $exePath
        if (-not (Test-Path -LiteralPath $command) -or (Get-Item -LiteralPath $command).GetValue('') -ne $expected) {
            continue
        }
        Clear-ClassDefault "HKCU:\Software\Classes\$($pair[0])" $pair[1]
        Clear-ClassDefault $command $expected
        Clear-ClassDefault "$type\shell\open" $null
        Clear-ClassDefault "$type\shell" $null
        Clear-ClassDefault "$type\DefaultIcon" "$exePath,0"
        Clear-ClassDefault "$type\DefaultIcon" "$(Join-Path $TargetDir 'resources\icon.ico'),0"
        Clear-ClassDefault $type $pair[2]
    }
    $entry = Get-Item -LiteralPath $uninstallKey
    foreach ($value in @('DisplayName', 'DisplayVersion', 'Publisher', 'InstallLocation', 'DisplayIcon',
                         'UninstallString', 'QuietUninstallString', 'NoModify', 'NoRepair')) {
        if ($entry.GetValueNames() -contains $value) { Remove-ItemProperty -LiteralPath $uninstallKey -Name $value }
    }
    if ($entry.SubKeyCount -eq 0 -and $entry.ValueCount -eq 0) { Remove-Item -LiteralPath $uninstallKey }
}

if ($PurgeData) {
    $dataDir = [IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'MacroRecorder'))
    if ([IO.Path]::GetFileName($dataDir) -ne 'MacroRecorder') { throw 'Invalid user library path.' }
    if (Test-Path -LiteralPath $dataDir) {
        if ((Get-Item -LiteralPath $dataDir -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Refusing to purge a linked library.'
        }
        Remove-Item -LiteralPath $dataDir -Recurse -Force
    }
}

Remove-Item -LiteralPath $manifest -Force
Remove-Item -LiteralPath $PSCommandPath -Force
if (-not [IO.Directory]::GetFileSystemEntries($TargetDir).Length) { [IO.Directory]::Delete($TargetDir) }
if (-not $Silent) { Write-Host 'Macro Recorder has been uninstalled.' }
'@
$allFiles = @(@($previousFiles) + $ownedFiles | Where-Object { $_ } | Sort-Object -Unique)
[IO.File]::WriteAllLines($manifestPath, [string[]]$allFiles)
Set-Content -LiteralPath $uninstallerPath -Value $uninstallerScript -Encoding UTF8

# 5. Add to Windows Add/Remove Programs (Registry)
$uninstallKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MacroRecorder"
if (-not (Test-Path -LiteralPath $uninstallKey)) { New-Item -Path $uninstallKey -Force | Out-Null }
Set-ItemProperty -Path $uninstallKey -Name "DisplayName" -Value "Macro Recorder"
Set-ItemProperty -Path $uninstallKey -Name "DisplayVersion" -Value "1.0.0"
Set-ItemProperty -Path $uninstallKey -Name "Publisher" -Value "smilekritik"
Set-ItemProperty -Path $uninstallKey -Name "InstallLocation" -Value $TargetDir
Set-ItemProperty -Path $uninstallKey -Name "DisplayIcon" -Value "$iconPath,0"
Set-ItemProperty -Path $uninstallKey -Name "UninstallString" -Value "powershell.exe -ExecutionPolicy Bypass -NoProfile -File `"$uninstallerPath`""
Set-ItemProperty -Path $uninstallKey -Name "QuietUninstallString" -Value "powershell.exe -ExecutionPolicy Bypass -NoProfile -File `"$uninstallerPath`" -Silent"
Set-ItemProperty -Path $uninstallKey -Name "NoModify" -Value 1
Set-ItemProperty -Path $uninstallKey -Name "NoRepair" -Value 1

Write-SetupLog "Registered in Windows Add/Remove Programs"
Write-SetupLog "Macro Recorder installation completed successfully!"
