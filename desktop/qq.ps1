param([switch]$SelfTest)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Net.Http
$listener = [Windows.UI.Notifications.Management.UserNotificationListener,Windows.UI.Notifications,ContentType=WindowsRuntime]::Current
$kind = [Windows.UI.Notifications.NotificationKinds,Windows.UI.Notifications,ContentType=WindowsRuntime]::Toast
[Windows.UI.Notifications.UserNotification,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null
$resultType = [Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]]
$method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
$waitMethod = $method.MakeGenericMethod($resultType)

function Convert-QQToast([string[]]$Lines, [string[]]$Sources) {
    if ($Lines.Count -lt 2) { return }
    $title = $Lines[0].Trim()
    if ($Sources -cnotcontains $title) { return }
    # Ignore older items in grouped notifications.
    $body = $Lines[-1].Trim()
    if (!$body -or $body.Length -gt 2000 -or $body -match '验证码|动态码|密码|口令|支付码|登录码|二次验证|OTP\b|verification code') { return }
    return @{source=$title; text=$body}
}
if ($SelfTest) {
    if (!$waitMethod -or !(Convert-QQToast @('课程群','明天交作业') @('课程群'))) { throw 'self-test' }
    if ((Convert-QQToast @('私人','明天交作业') @('课程群')) -or (Convert-QQToast @('课程群','验证码 123456') @('课程群'))) { throw 'filter failed' }
    Write-Host 'Self-test OK. No notifications read.'
    exit 0
}
Write-Host 'TaskFlow · QQ 桌面助手   关闭本窗口即可停止'
Write-Host '仅匹配 QQ 系统通知标题，不读取聊天历史。通知权限由 Windows 控制。'
if ($listener.GetAccessStatus().ToString() -ne 'Allowed') {
    Write-Host '当前进程没有通知权限。请检查 Windows 设置中的通知访问权限；不可用时可手动导入。'
    exit 1
}
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.AllowAutoRedirect = $false
$handler.UseProxy = $false
$client = New-Object System.Net.Http.HttpClient($handler)
$client.Timeout = [TimeSpan]::FromSeconds(6)
$credential = Read-Host '粘贴智能收件箱中的 Windows 配对码并回车' -AsSecureString
$key = [System.Net.NetworkCredential]::new('', $credential).Password.Trim()
if ($key -cnotmatch '^[A-Za-z0-9_-]{43}$') { throw '配对码格式错误' }
$client.DefaultRequestHeaders.Add('X-TaskFlow-Device',$key)
$key=$null

function Send-TaskFlow([string]$Route,$Payload) {
    $body = [System.Net.Http.StringContent]::new(($Payload | ConvertTo-Json -Compress),[Text.Encoding]::UTF8,'application/json')
    $reply = $client.PostAsync("http://127.0.0.1:8765/api/v1/qq/$Route",$body).GetAwaiter().GetResult()
    try {
        if ([int]$reply.StatusCode -eq 401) { Write-Host '配对已失效。'; exit 1 }
        if ([int]$reply.StatusCode -in 403,422) { return @{result='skipped'} }
        if (!$reply.IsSuccessStatusCode) { throw '服务暂不可用' }
        return ($reply.Content.ReadAsStringAsync().GetAwaiter().GetResult() | ConvertFrom-Json)
    } finally { $reply.Dispose(); $body.Dispose() }
}
$prefs = Send-TaskFlow 'heartbeat' @{}
if ($prefs.kind -ne 'windows') { throw '请使用 Windows 配对码' }
Write-Host "接收账号 $($prefs.account)    允许来源 $($prefs.sources -join ' / ')"
Write-Host 'Windows 通知权限覆盖所有应用。助手只提取 QQ 通知中的标题与白名单聊天的消息，匹配内容发往本机。'
if ((Read-Host '确认账号与来源后输入 Y 开始') -ne 'Y') { exit 0 }
$start = [DateTimeOffset]::UtcNow
$last = $start.AddSeconds(-10)
$seen = @{}
$allowed=$prefs.sources -join '|'
Write-Host '已启动，等待新的 QQ 通知…'
while ($true) {
    try {
        if (($listener.GetAccessStatus().ToString()) -ne 'Allowed') { Write-Host '通知权限已撤回'; break }
        if (([DateTimeOffset]::UtcNow-$last).TotalSeconds -ge 8) {
            $prefs = Send-TaskFlow 'heartbeat' @{}
            if (($prefs.sources -join '|') -cne $allowed) {
                Write-Host '允许来源已更新，请重启助手并确认。'
                break
            }
            $last=[DateTimeOffset]::UtcNow
        }
        $job=$waitMethod.Invoke($null,@($listener.GetNotificationsAsync($kind)))
        $items=$job.GetAwaiter().GetResult()
        foreach ($item in $items) {
            if (!$item.AppInfo -or $item.AppInfo.AppUserModelId -cne 'QQ') { continue }
            $created=[DateTimeOffset]$item.CreationTime
            if ($created -lt $start) { continue }
            $identity="$($item.Id)-$($created.UtcDateTime.Ticks)"
            if ($seen.ContainsKey($identity)) { continue }
            $binding=$item.Notification.Visual.GetBinding('ToastGeneric')
            if (!$binding) { continue }
            $lines=@($binding.GetTextElements() | ForEach-Object { $_.Text })
            $payload=Convert-QQToast $lines $prefs.sources
            if ($payload) {
                $payload.received_at=$created.ToString('o')
                $r=Send-TaskFlow 'events' $payload
                Write-Host "QQ 通知已处理 · $($r.result)"
            } else { Write-Host '检测到 QQ 通知，标题未匹配或内容不适用。' }
            $seen[$identity]=$true
        }
        if ($seen.Count -gt 2000) { $seen.Clear(); $start=[DateTimeOffset]::UtcNow }
    } catch { Write-Host '读取通知或连接本机失败，稍后重试。'; Start-Sleep -Seconds 5 }
    Start-Sleep -Seconds 2
}
