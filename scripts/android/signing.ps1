function Set-PrivateKeyDirectory([string] $Directory) {
    $folder = New-Item -ItemType Directory -Force -Path $Directory
    $acl = [System.Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new(
        $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'
    ))
    Set-Acl -LiteralPath $folder.FullName -AclObject $acl
}

function New-AndroidSigningKey([string] $Key, [string] $PasswordFile) {
    Set-PrivateKeyDirectory (Split-Path -Parent $Key)
    $bytes = [byte[]]::new(32)
    [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
    $env:STREAMSPLEASE_SIGNING_PASSWORD = [Convert]::ToBase64String($bytes)
    $env:STREAMSPLEASE_SIGNING_PASSWORD | ConvertTo-SecureString -AsPlainText -Force |
        ConvertFrom-SecureString | Set-Content -LiteralPath $PasswordFile
    $options = @('-genkeypair', '-storetype', 'PKCS12', '-keyalg', 'RSA', '-keysize', '3072',
        '-dname', 'CN=StreamsPlease Android', '-alias', 'streamsplease', '-validity', '10000')
    & keytool.exe @options -storepass:env STREAMSPLEASE_SIGNING_PASSWORD -keystore $Key
    Assert-AndroidStep 'Key generation'
}

function Get-AndroidSigningKey([string] $Directory) {
    $key = Join-Path $Directory 'streamsplease.p12'
    $password = Join-Path $Directory 'password.dpapi'
    if ((Test-Path $key) -ne (Test-Path $password)) {
        throw 'Restore the missing signing file before building an update.'
    }
    if (-not (Test-Path $key)) {
        New-AndroidSigningKey $key $password
    } else {
        $env:STREAMSPLEASE_SIGNING_PASSWORD = Get-Content -LiteralPath $password |
            ConvertTo-SecureString | ConvertFrom-SecureString -AsPlainText
    }
    return $key
}

function Assert-AndroidPackage([string] $Unsigned, $Edition) {
    $manifest = & aapt2.exe dump badging $Unsigned
    Assert-AndroidStep 'Read APK version'
    if (!$manifest[0].Contains("name='$($Edition.identifier)'")) { throw "Unexpected application ID in $Unsigned" }
    $code = Get-AndroidVersionCode $Edition.version
    if (!$manifest[0].Contains("versionCode='$code'")) { throw "Unexpected Android version code in $Unsigned" }
    if (!$manifest[0].Contains("versionName='$($Edition.version)'")) { throw "Unexpected APK version in $Unsigned" }
    & zipalign.exe -c -P 16 4 $Unsigned
    Assert-AndroidStep 'APK alignment check'
}

function Write-AndroidPackage([string] $Abi, $Edition, [string] $Key, [string] $OutputDirectory) {
    $unsigned = Get-Item "src-tauri\gen\android\app\build\outputs\apk\$Abi\release\app-$Abi-release-unsigned.apk"
    Assert-AndroidPackage $unsigned.FullName $Edition
    $apk = Join-Path $OutputDirectory "$(Get-AndroidPrefix $Edition)-$Abi.apk"
    $options = @('--ks', $Key, '--ks-key-alias', 'streamsplease', '--ks-pass', 'env:STREAMSPLEASE_SIGNING_PASSWORD')
    & apksigner.bat sign @options --v4-signing-enabled false --out $apk $unsigned.FullName
    Assert-AndroidStep 'APK signing'
    & apksigner.bat verify --verbose --print-certs $apk
    Assert-AndroidStep 'APK signature verification'
    $hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
    "$hash  $(Split-Path -Leaf $apk)" | Set-Content "$apk.sha256" -Encoding ascii
    Write-Output "Built $apk"
}
