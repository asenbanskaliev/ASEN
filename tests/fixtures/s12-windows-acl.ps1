#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateSet('coordinator', 'publisher', 'runtime')][string]$Role = 'coordinator',
    [string]$Root,
    [string]$ExpectedSid,
    [switch]$PolicyDiagnosticOnly
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$branch = 'refs/heads/feat/asen-equipo-E-S12-g2-preflight-20261128'
$workflowPath = '.github/workflows/s12-windows-acl-evidence.yml'
$packageText = @'
param([string]$Dependency)
if ($Dependency -cne 's12-inert-dependency-v1') { throw 'Invalid inert dependency' }
's12-inert-execution-v1'
'@
$dependencyText = 's12-inert-dependency-v1'
$stateText = 's12-inert-mutable-state-v1'
$utf8 = [Text.UTF8Encoding]::new($false)
$adminSid = 'S-1-5-32-544'
$usersSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')

# Win32 errors distinguish access denial (5) from bad paths, sharing violations,
# policy, etc. OPEN_EXISTING with requested rights does not mutate directories.
$nativeSource = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Security.Principal;
using Microsoft.Win32.SafeHandles;

public sealed class S12PolicyReadException : Win32Exception {
    public string Operation { get; private set; }
    public uint NtStatus { get; private set; }
    public S12PolicyReadException(string operation, uint status, int win32) : base(win32) {
        Operation = operation; NtStatus = status;
    }
}

public static class S12AclNative {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFile(string path, uint rights, uint share,
        IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool MoveFileEx(string source, string destination, uint flags);
    [DllImport("advapi32.dll", SetLastError=true)]
    static extern bool GetTokenInformation(IntPtr token, int infoClass,
        out int value, int length, out int returned);

    public static int Open(string path, uint rights, bool directory) {
        using (var h = CreateFile(path, rights, 7, IntPtr.Zero, 3,
                   directory ? 0x02000000u : 0u, IntPtr.Zero)) {
            return h.IsInvalid ? Marshal.GetLastWin32Error() : 0;
        }
    }
    public static int Replace(string source, string destination) {
        return MoveFileEx(source, destination, 1) ? 0 : Marshal.GetLastWin32Error();
    }
    public static int Elevation(IntPtr token) {
        int value, returned;
        if (!GetTokenInformation(token, 20, out value, 4, out returned))
            throw new Win32Exception(Marshal.GetLastWin32Error());
        return value;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ObjectAttributes {
        public int Length;
        public IntPtr RootDirectory, ObjectName;
        public uint Attributes;
        public IntPtr SecurityDescriptor, SecurityQualityOfService;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct UnicodeString {
        public ushort Length, MaximumLength;
        public IntPtr Buffer;
    }
    [DllImport("advapi32.dll")]
    static extern uint LsaOpenPolicy(IntPtr system, ref ObjectAttributes attributes,
        uint access, out IntPtr policy);
    [DllImport("advapi32.dll")]
    static extern uint LsaEnumerateAccountsWithUserRight(IntPtr policy, ref UnicodeString right,
        out IntPtr buffer, out uint count);
    [DllImport("advapi32.dll")] static extern uint LsaNtStatusToWinError(uint status);
    [DllImport("advapi32.dll")] static extern uint LsaFreeMemory(IntPtr buffer);
    [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr policy);

    // Read-only policy handle: no right is granted by the fixture.
    public static string[] Assigned(string right) {
        var attr = new ObjectAttributes();
        attr.Length = Marshal.SizeOf(typeof(ObjectAttributes));
        IntPtr policy;
        uint status = LsaOpenPolicy(IntPtr.Zero, ref attr, 0x0801, out policy);
        if (status != 0) throw new S12PolicyReadException("open-policy", status, (int)LsaNtStatusToWinError(status));
        var name = new UnicodeString();
        name.Length = (ushort)(right.Length * 2);
        name.MaximumLength = (ushort)(name.Length + 2);
        name.Buffer = Marshal.StringToHGlobalUni(right);
        IntPtr buffer = IntPtr.Zero;
        try {
            uint count;
            status = LsaEnumerateAccountsWithUserRight(policy, ref name, out buffer, out count);
            if (status == 0x8000001a) return new string[0];
            if (status != 0) throw new S12PolicyReadException("enumerate-right", status, (int)LsaNtStatusToWinError(status));
            var sids = new string[count];
            for (int i=0; i<sids.Length; i++)
                sids[i] = new SecurityIdentifier(Marshal.ReadIntPtr(buffer, i*IntPtr.Size)).Value;
            return sids;
        } finally {
            if (buffer != IntPtr.Zero) LsaFreeMemory(buffer);
            Marshal.FreeHGlobal(name.Buffer);
            LsaClose(policy);
        }
    }
}
'@

function Require([bool]$Condition, [string]$Code) {
    if (-not $Condition) { throw [InvalidOperationException]::new($Code) }
}

function Get-TextHash([string]$Text) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($sha.ComputeHash($utf8.GetBytes($Text))).Replace('-', '') }
    finally { $sha.Dispose() }
}

function Get-BundleHashes {
    [ordered]@{
        package = (Get-FileHash -LiteralPath $package -Algorithm SHA256).Hash
        dependency = (Get-FileHash -LiteralPath $dependency -Algorithm SHA256).Hash
    }
}

function Assert-Hashes($Actual, $Expected) {
    Require ($Actual.package -ceq $Expected.package -and $Actual.dependency -ceq $Expected.dependency) 'bundle-hash-mismatch'
}

function Set-FixtureAcl([string]$Path, [bool]$Directory, [hashtable]$Grants) {
    $acl = if ($Directory) { [Security.AccessControl.DirectorySecurity]::new() }
           else { [Security.AccessControl.FileSecurity]::new() }
    $inherit = if ($Directory) { 'ContainerInherit, ObjectInherit' } else { 'None' }
    $acl.SetAccessRuleProtection($true, $false)
    # Take ownership of objects produced by the publisher before testing the seal.
    $acl.SetOwner($coordinator.User)
    $rights = @{ 'S-1-5-18' = 'FullControl' }
    $rights[$coordinator.User.Value] = 'FullControl'
    foreach ($sid in $Grants.Keys) { $rights[$sid] = $Grants[$sid] }
    foreach ($sid in $rights.Keys) {
        $rule = [Security.AccessControl.FileSystemAccessRule]::new(
            [Security.Principal.SecurityIdentifier]::new($sid), $rights[$sid], $inherit, 'None', 'Allow')
        $acl.AddAccessRule($rule)
    }
    Set-Acl -LiteralPath $Path -AclObject $acl
}

function Get-TokenWitness {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    try {
        $whoami = Join-Path ([Environment]::SystemDirectory) 'whoami.exe'
        $groups = & $whoami /groups /fo csv /nh
        Require ($LASTEXITCODE -eq 0) 'token-groups-unavailable'
        # CSV labels/attributes are localized; match only the exact SID field.
        $csv = $groups -join "`n"
        $elevation = [S12AclNative]::Elevation($identity.Token)
        $adminAbsent = $csv -notmatch ('"' + $adminSid + '"')
        $medium = $csv -match '"S-1-16-8192"'
        $batch = $csv -match '"S-1-5-3"'
        $standardUsers = $csv -match '"S-1-5-32-545"'
        Require ($identity.User.Value -ceq $ExpectedSid -and $elevation -eq 0 -and
            $adminAbsent -and $medium -and $batch -and $standardUsers) 'unexpected-task-token'
        [ordered]@{
            sid = $identity.User.Value; elevated = $false; administratorsSidAbsent = $true
            integritySid = 'S-1-16-8192'; batchSidPresent = $true; usersSidPresent = $true
        }
    } finally { $identity.Dispose() }
}

function Invoke-FixtureRole {
    Require ($ExpectedSid -match '^S-1-5-21-\d+-\d+-\d+-\d+$' -and
        [IO.Path]::IsPathRooted($Root) -and (Split-Path -Leaf $Root) -cmatch '^s12-acl-[0-9a-f]{32}$') 'invalid-task-arguments'
    $store = Join-Path $Root 'store'
    $bundle = Join-Path $store 'bundle'
    $package = Join-Path $bundle 'inert.ps1'
    $dependency = Join-Path $bundle 'dependency.txt'
    $state = Join-Path $Root "state-$Role"
    $marker = Join-Path $state 'mutable.txt'
    $resultPath = Join-Path $state 'observation.json'
    $stage = 'token'
    try {
        Add-Type -Path (Join-Path $Root 'harness/native.dll')
        $observation = [ordered]@{ token = Get-TokenWitness; role = $Role }
        $stage = 'sandbox-parent-delete-child'
        # The parent can authorize removal even when the sandbox denies DELETE.
        # Probe only this right on the existing parent; never mutate it.
        $parentDeleteChild = [S12AclNative]::Open(([IO.Path]::GetDirectoryName($Root)), 0x40, $true)
        Require ($parentDeleteChild -eq 5) "sandbox-parent-delete-child-expected-win32-5-observed-$parentDeleteChild"
        $observation.parentDeleteChildWin32 = $parentDeleteChild
        $stage = 'mutable-state'
        [IO.File]::WriteAllText($marker, $stateText, $utf8)
        Require ([IO.File]::ReadAllText($marker) -ceq $stateText) 'state-readback-mismatch'
        $observation.mutableState = "state-$Role/mutable.txt"
        if ($Role -ceq 'publisher') {
            $stage = 'publish'
            [IO.File]::WriteAllText($package, $packageText, $utf8)
            [IO.File]::WriteAllText($dependency, $dependencyText, $utf8)
            $observation.hashes = Get-BundleHashes
        } else {
            $stage = 'verified-execute'
            $before = Get-BundleHashes
            Assert-Hashes $before @{ package = Get-TextHash $packageText; dependency = Get-TextHash $dependencyText }
            $execute = [S12AclNative]::Open($package, 0x20, $false) # FILE_EXECUTE
            Require ($execute -eq 0) "package-execute-right-$execute"
            $observation.executeRightWin32 = $execute
            $observation.execution = & $package -Dependency ([IO.File]::ReadAllText($dependency))
            Require ($observation.execution -ceq 's12-inert-execution-v1') 'inert-execution-mismatch'

            $stage = 'effective-denial'
            # Do not delete, rename, or mutate directories. Probe each individual right.
            $observations = [Collections.Generic.List[object]]::new()
            $fileRights = [ordered]@{ WriteData = 2; AppendData = 4; Delete = 0x10000; WriteDac = 0x40000; WriteOwner = 0x80000 }
            $dirRights = [ordered]@{ AddFile = 2; AddDirectory = 4; DeleteChild = 0x40; Delete = 0x10000; WriteDac = 0x40000; WriteOwner = 0x80000 }
            foreach ($target in @(
                @{ name = 'inert.ps1'; path = $package; directory = $false; rights = $fileRights },
                @{ name = 'dependency.txt'; path = $dependency; directory = $false; rights = $fileRights },
                @{ name = 'bundle'; path = $bundle; directory = $true; rights = $dirRights },
                @{ name = 'store'; path = $store; directory = $true; rights = $dirRights },
                @{ name = 'sandbox-root'; path = $Root; directory = $true; rights = $dirRights }
            )) {
                Require (([S12AclNative]::Open($target.path, 0x80, $target.directory)) -eq 0) "target-unreadable-$($target.name)"
                foreach ($right in $target.rights.Keys) {
                    $code = [S12AclNative]::Open($target.path, $target.rights[$right], $target.directory)
                    Require ($code -eq 5) "expected-win32-5-$($target.name)-$right-observed-$code"
                    $observations.Add([ordered]@{ target = $target.name; right = $right; win32 = $code })
                }
            }
            $observation.deniedOpens = $observations.ToArray()

            $stage = 'replacement'
            $source = Join-Path $state 'replacement-source.txt'
            $control = Join-Path $state 'replacement-target.txt'
            [IO.File]::WriteAllText($source, $stateText, $utf8)
            [IO.File]::WriteAllText($control, 'original-control', $utf8)
            $replaced = [S12AclNative]::Replace($source, $control)
            Require ($replaced -eq 0 -and [IO.File]::ReadAllText($control) -ceq $stateText) "state-replace-control-$replaced"
            [IO.File]::WriteAllText($source, $stateText, $utf8)
            $denied = [S12AclNative]::Replace($source, $package)
            Require ($denied -eq 5 -and [IO.File]::ReadAllText($source) -ceq $stateText) "bundle-replace-expected-win32-5-observed-$denied"
            $observation.replaceWin32 = [ordered]@{ stateControl = $replaced; package = $denied }
            $after = Get-BundleHashes
            Assert-Hashes $after $before
            $observation.hashesBefore = $before
            $observation.hashesAfter = $after
        }
        [IO.File]::WriteAllText($resultPath, ($observation | ConvertTo-Json -Depth 7 -Compress), $utf8)
    } catch {
        # Only fixture-authored Require messages cross into the public receipt.
        $reason = if ($_.Exception -is [InvalidOperationException] -and $_.Exception.Message -cmatch '^[a-zA-Z0-9-]+$') {
            $_.Exception.Message
        } else { 'unexpected-task-exception' }
        $failure = @{ failure = $reason; stage = $stage; hresult = $_.Exception.HResult }
        [IO.File]::WriteAllText($resultPath, ($failure | ConvertTo-Json -Compress), $utf8)
        exit 1
    }
}

# Este corte solo diagnostica. No admite ejecución de roles ni creación de cuentas.
Require ($Role -ceq 'coordinator' -and $PolicyDiagnosticOnly.IsPresent) 'diagnostic-only-required'

# Refuse ordinary local execution and all other event/ref/runner combinations.
Require ($env:GITHUB_ACTIONS -ceq 'true' -and $env:GITHUB_EVENT_NAME -ceq 'push' -and
    $env:GITHUB_REF -ceq $branch -and $env:RUNNER_OS -ceq 'Windows' -and
    $env:RUNNER_ENVIRONMENT -ceq 'github-hosted' -and
    $env:GITHUB_WORKFLOW_REF -ceq "$($env:GITHUB_REPOSITORY)/${workflowPath}@$branch" -and
    $env:GITHUB_SHA -cmatch '^[0-9a-f]{40}$' -and $env:GITHUB_RUN_ID -match '^\d+$' -and
    $env:GITHUB_RUN_ATTEMPT -match '^\d+$' -and -not $PSBoundParameters.ContainsKey('Root') -and
    -not $PSBoundParameters.ContainsKey('ExpectedSid')) 'requires-isolated-hosted-workflow'

function Get-BatchPolicy {
    [ordered]@{
        allow = @($nativePolicyType::Assigned('SeBatchLogonRight') | Sort-Object)
        deny = @($nativePolicyType::Assigned('SeDenyBatchLogonRight') | Sort-Object)
    }
}

function Get-PolicyDecision([string[]]$Allow, [string[]]$Deny) {
    $grant = $Allow -contains 'S-1-1-0' -or $Allow -contains 'S-1-5-11' -or $Allow -contains 'S-1-5-32-545'
    [ordered]@{
        standardAllowPresent = [bool]$grant
        denyAssignmentPresent = [bool]($Deny.Count -gt 0)
        ready = [bool]($grant -and $Deny.Count -eq 0)
    }
}

# No mensajes libres, nombres, SID de cuentas ni volcado de políticas.
function Get-PolicyFailure([System.Management.Automation.ErrorRecord]$Record, [string]$Step) {
    $result = [ordered]@{ step = $Step; category = 'unclassified'; hresult = $Record.Exception.HResult }
    $exception = $Record.Exception
    for ($depth = 0; $null -ne $exception -and $depth -lt 8; $depth++) {
        if ($exception.GetType().FullName -ceq 'S12PolicyReadException') {
            $result.category = 'native-policy-query-failed'
            $result.operation = $exception.Operation
            $result.ntstatus = ('0x{0:X8}' -f $exception.NtStatus)
            $result.win32 = $exception.NativeErrorCode
            return $result
        }
        $exception = $exception.InnerException
    }
    if ($Step -in @('type-binding', 'diagnostic-self-test')) { $result.category = 'fixture-binding-or-test-failed' }
    elseif ($Record.FullyQualifiedErrorId -ceq 'TypeNotFound') { $result.category = 'fixture-type-not-found' }
    return $result
}

function Assert-PolicyUnchanged {
    $current = Get-BatchPolicy
    Require ((($current.allow -join ',') -ceq ($initialPolicy.allow -join ',')) -and
        (($current.deny -join ',') -ceq ($initialPolicy.deny -join ','))) 'batch-policy-changed'
}

function Invoke-LimitedTask([string]$Kind, [string]$Account, [string]$Sid) {
    $taskName = "s12-acl-$id-$Kind"
    $resultPath = Join-Path $Root "state-$Kind/observation.json"
    $arguments = '-NoProfile -NonInteractive -File "{0}" -Role {1} -Root "{2}" -ExpectedSid {3}' -f $worker, $Kind, $Root, $Sid
    $exe = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell/v1.0/powershell.exe'
    $action = New-ScheduledTaskAction -Execute $exe -Argument $arguments -WorkingDirectory $Root
    $principal = New-ScheduledTaskPrincipal -UserId $Account -LogonType S4U -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::FromMinutes(2))
    Require (-not (Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -CEQ $taskName)) 'fixture-task-name-collision'
    Assert-PolicyUnchanged
    $tasks.Add($taskName)
    # No -Force, no credentials, no retry under another identity or logon policy.
    try {
        $task = Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings
    } finally { Assert-PolicyUnchanged }
    Require ($task.Principal.LogonType -eq 'S4U' -and $task.Principal.RunLevel -eq 'Limited') 'unexpected-task-registration'
    $previous = (Get-ScheduledTaskInfo -TaskName $taskName).LastRunTime
    Start-ScheduledTask -TaskName $taskName
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        Start-Sleep -Milliseconds 250
        $info = Get-ScheduledTaskInfo -TaskName $taskName
        $current = Get-ScheduledTask -TaskName $taskName
        if ($info.LastRunTime -gt $previous -and $current.State -notin @('Running', 'Queued')) { break }
    } while ($timer.Elapsed.TotalSeconds -lt 75)
    Require ($info.LastRunTime -gt $previous -and $current.State -notin @('Running', 'Queued')) 's4u-task-did-not-complete'
    if ($info.LastTaskResult -ne 0 -and -not [IO.File]::Exists($resultPath)) {
        throw [InvalidOperationException]::new("s4u-task-no-witness-result-$($info.LastTaskResult)")
    }
    Require ([IO.File]::Exists($resultPath)) 's4u-task-missing-witness'
    $observed = [IO.File]::ReadAllText($resultPath) | ConvertFrom-Json
    if ($null -ne $observed.PSObject.Properties['failure']) {
        $receipt.failureObservation = $observed
        throw [InvalidOperationException]::new('fixture-task-observation-failed')
    }
    Require ($info.LastTaskResult -eq 0 -and $observed.token.sid -ceq $Sid -and $observed.role -ceq $Kind) 'task-witness-mismatch'
    $observed | Add-Member -NotePropertyName scheduler -NotePropertyValue @{ logon = 'S4U'; runLevel = 'Limited'; result = 0 }
    Assert-PolicyUnchanged
    $observed
}

$receipt = [ordered]@{
    schema = 'asen.s12.windows-acl-evidence.v1'; status = 'blocked'; scope = 'inert fixture on this hosted NTFS VM only'
    sha = $env:GITHUB_SHA; runId = $env:GITHUB_RUN_ID; attempt = $env:GITHUB_RUN_ATTEMPT
    workflow = $workflowPath; runnerOs = $env:RUNNER_OS; launchReady = $false
    limits = @('No Pi/ASEN install or activation; no G05/G06 acceptance or Pi dependency closure.',
        'Only listed rights, paths, identities, dependency and operations were observed.',
        'Cleanup covers named tasks, local accounts and sandbox; OS-managed audit logs/profiles are left to VM disposal.')
}
$tasks = [Collections.Generic.List[string]]::new()
$accounts = [Collections.Generic.List[string]]::new()
$ownedRoot = $false
$initialPolicy = $null
$coordinator = $null
$stage = 'host-preflight'
$policyStep = 'not-started'
$nativePolicyType = $null
try {
    $receipt.fixtureSha256 = (Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash
    $receipt.workflowSha256 = (Get-FileHash -LiteralPath (Join-Path $PSScriptRoot "../../$workflowPath") -Algorithm SHA256).Hash
    $coordinator = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($coordinator)
    Require ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) 'host-needs-elevated-coordinator'
    $tempRoot = Get-Item -LiteralPath $env:RUNNER_TEMP
    Require ($tempRoot.PSIsContainer -and -not ($tempRoot.Attributes -band [IO.FileAttributes]::ReparsePoint) -and
        ([IO.DriveInfo]::new([IO.Path]::GetPathRoot($tempRoot.FullName))).DriveFormat -ceq 'NTFS') 'host-needs-local-ntfs-temp'
    $id = [Guid]::NewGuid().ToString('N')
    $Root = Join-Path $tempRoot.FullName "s12-acl-$id"
    $null = New-Item -ItemType Directory -Path $Root
    $ownedRoot = $true
    Set-FixtureAcl $Root $true @{}
    $harness = Join-Path $Root 'harness'
    $compiler = Join-Path $Root 'compiler-temp'
    $null = New-Item -ItemType Directory -Path $harness, $compiler
    $originalTemp = $env:TEMP
    $originalTmp = $env:TMP
    try {
        $env:TEMP = $compiler
        $env:TMP = $compiler
        Add-Type -TypeDefinition $nativeSource -OutputAssembly (Join-Path $harness 'native.dll')
    } finally {
        $env:TEMP = $originalTemp
        $env:TMP = $originalTmp
    }
    $worker = Join-Path $harness 'fixture.ps1'
    [IO.File]::Copy($PSCommandPath, $worker)
    Require ((Get-FileHash -LiteralPath $worker -Algorithm SHA256).Hash -ceq $receipt.fixtureSha256) 'worker-copy-mismatch'
    $stage = 's4u-policy-preflight'
    $receipt.diagnosticOnly = $true
    $policyStep = 'type-binding'
    # Reproducir la compilación original y observar si el tipo está disponible.
    # Si no lo está, cargar los bytes de la DLL propia sin mantener abierto el archivo.
    $nativePolicyType = 'S12AclNative' -as [type]
    $receipt.policyProbe = [ordered]@{ typeAvailableAfterCompile = ($null -ne $nativePolicyType) }
    if ($null -eq $nativePolicyType) {
        $assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $harness 'native.dll')))
        $nativePolicyType = $assembly.GetType('S12AclNative', $true)
    }
    Require ($null -ne $nativePolicyType -and $null -ne $nativePolicyType.GetMethod('Assigned')) 'native-policy-type-unavailable'
    $receipt.policyProbe.typeAvailableForQuery = $true

    $policyStep = 'diagnostic-self-test'
    foreach ($sid in @('S-1-1-0', 'S-1-5-11', 'S-1-5-32-545')) {
        Require ((Get-PolicyDecision -Allow @($sid) -Deny @()).ready) 'diagnostic-allow-case-failed'
    }
    Require (-not (Get-PolicyDecision -Allow @() -Deny @()).ready) 'diagnostic-no-allow-case-failed'
    Require (-not (Get-PolicyDecision -Allow @('S-1-5-32-545') -Deny @('S-1-1-0')).ready) 'diagnostic-deny-case-failed'
    # La excepción sintética debe conservar ambos códigos sin publicar texto libre.
    $exceptionType = $nativePolicyType.Assembly.GetType('S12PolicyReadException', $true)
    try { throw [Activator]::CreateInstance($exceptionType, [object[]]@('open-policy', [uint32]3221225506, [int]5)) }
    catch {
        $synthetic = Get-PolicyFailure $_ 'allow-query'
        Require ($synthetic.category -ceq 'native-policy-query-failed' -and $synthetic.ntstatus -ceq '0xC0000022' -and $synthetic.win32 -eq 5) 'diagnostic-native-error-case-failed'
    }
    $receipt.policyProbe.syntheticCasesPassed = 6

    $policyStep = 'allow-query'
    $allow = @($nativePolicyType::Assigned('SeBatchLogonRight') | Sort-Object)
    $receipt.policyProbe.allowQueryCompleted = $true
    $policyStep = 'deny-query'
    $deny = @($nativePolicyType::Assigned('SeDenyBatchLogonRight') | Sort-Object)
    $receipt.policyProbe.denyQueryCompleted = $true
    $initialPolicy = [ordered]@{ allow = $allow; deny = $deny }
    $policyStep = 'evaluate'
    $decision = Get-PolicyDecision -Allow $allow -Deny $deny
    $receipt.policyProbe.decision = $decision
    if ($decision.ready) {
        $receipt.status = 'diagnostic-only'
        $receipt.reason = 'preexisting-policy-observed-not-acceptance'
    } else {
        $receipt.reason = 'host-lacks-preexisting-standard-batch-policy'
    }
    # No iniciar tareas, cuentas, ejecución de paquete ni pruebas de ACL en este corte.

} catch {
    $receipt.stage = $stage
    $receipt.hresult = $_.Exception.HResult
    if ($stage -ceq 's4u-policy-preflight') { $receipt.policyFailure = Get-PolicyFailure $_ $policyStep }
    $receipt.reason = if ($_.Exception -is [InvalidOperationException] -and $_.Exception.Message -cmatch '^[a-zA-Z0-9-]+$') {
        $_.Exception.Message
    } else { 'host-or-fixture-exception' }
    if ($receipt.Contains('failureObservation')) { $receipt.status = 'failed' }
} finally {
    $cleanup = [ordered]@{ taskAbsenceVerified = 0; accountAbsenceVerified = 0; sandboxAbsent = -not $ownedRoot; errors = @() }
    foreach ($task in $tasks) {
        try {
            $current = Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -CEQ $task
            if ($null -ne $current) {
                if ($current.State -in @('Running', 'Queued')) {
                    Stop-ScheduledTask -InputObject $current
                    $stopTimer = [Diagnostics.Stopwatch]::StartNew()
                    do {
                        Start-Sleep -Milliseconds 250
                        $current = Get-ScheduledTask -TaskName $task -TaskPath '\'
                    } while ($current.State -in @('Running', 'Queued') -and $stopTimer.Elapsed.TotalSeconds -lt 15)
                    Require ($current.State -notin @('Running', 'Queued')) 'task-stop-timeout'
                }
                Unregister-ScheduledTask -InputObject $current -Confirm:$false
            }
            Require (-not (Get-ScheduledTask -TaskPath '\' | Where-Object TaskName -CEQ $task)) 'task-still-registered'
            $cleanup.taskAbsenceVerified++
        } catch { $cleanup.errors += 'task-cleanup-not-verified' }
    }
    foreach ($account in $accounts) {
        try {
            $current = Get-LocalUser | Where-Object Name -CEQ $account
            if ($null -ne $current) { Remove-LocalUser -SID $current.SID }
            Require (-not (Get-LocalUser | Where-Object Name -CEQ $account)) 'account-still-present'
            $cleanup.accountAbsenceVerified++
        } catch { $cleanup.errors += 'account-cleanup-not-verified' }
    }
    if ($ownedRoot) {
        try {
            Remove-Item -LiteralPath $Root -Recurse -Force
            Require (-not (Test-Path -LiteralPath $Root)) 'sandbox-still-present'
            $cleanup.sandboxAbsent = $true
        } catch { $cleanup.errors += 'sandbox-cleanup-not-verified' }
    }
    if ($null -ne $initialPolicy) {
        try { Assert-PolicyUnchanged; $receipt.batchPolicyUnchanged = $true }
        catch { $cleanup.errors += 'batch-policy-not-verified-unchanged' }
    }
    if ($null -ne $coordinator) { $coordinator.Dispose() }
    $receipt.cleanup = $cleanup
    if ($cleanup.errors.Count -ne 0) { $receipt.status = 'failed' }
    Write-Output ('S12_WINDOWS_ACL_RECEIPT ' + ($receipt | ConvertTo-Json -Depth 12 -Compress))
}
if ($receipt.status -cne 'diagnostic-only') { exit 1 }
