<?php
declare(strict_types=1);

require __DIR__.'/../digest/service.php';

function check(bool $condition, string $label): void
{
    if (!$condition) {
        throw new RuntimeException($label);
    }
}

$cwd = getcwd();
$tmp = sys_get_temp_dir().'/digest-'.bin2hex(random_bytes(8));
mkdir($tmp, 0700);
chdir($tmp);
try {
    $start = 1800000000;
    $now = $start + 43200;
    $config = ['secret'=>bin2hex(random_bytes(32)), 'channel'=>'123'];
    $sub = ['status'=>'enabled', 'type'=>'stream.online', 'version'=>'1',
        'condition'=>['broadcaster_user_id'=>'123'], 'transport'=>['method'=>'webhook', 'callback'=>CALLBACK]];
    $event = ['id'=>'77', 'type'=>'live', 'broadcaster_user_id'=>'123', 'started_at'=>gmdate('Y-m-d\TH:i:s\Z', $start)];
    $send = function ($id, $t, $body, $type='notification', $late=0, $tamper='') use ($config) {
        $stamp = gmdate('Y-m-d\TH:i:s', $t).'.123456789Z';
        $bytes = json_encode($body);
        return webhook($config, [
            'HTTP_TWITCH_EVENTSUB_MESSAGE_ID'=>$id, 'HTTP_TWITCH_EVENTSUB_MESSAGE_TYPE'=>$type,
            'HTTP_TWITCH_EVENTSUB_MESSAGE_TIMESTAMP'=>$stamp,
            'HTTP_TWITCH_EVENTSUB_MESSAGE_SIGNATURE'=>'sha256='.hash_hmac('sha256', $id.$stamp.$bytes, $config['secret']),
        ], $bytes.$tamper, $t+$late);
    };
    $payload = ['subscription'=>$sub, 'event'=>$event];
    check($send('a', $start, $payload, 'notification', 0, ' ')[0] === 403, 'tampering');
    check($send('b', $start, $payload, 'notification', 601)[0] === 403, 'stale event');
    $wrong = $payload;
    $wrong['event']['broadcaster_user_id'] = '55';
    check($send('c', $start, $wrong)[0] === 403, 'wrong channel');
    $verify = ['subscription'=>$sub,'challenge'=>'respond-exactly'];
    check($send('v', $start, $verify, 'webhook_callback_verification') === [200,'respond-exactly'], 'challenge');
    $offline = ['subscription'=>array_replace($sub, ['type'=>'stream.offline']), 'event'=>['broadcaster_user_id'=>'123']];
    $send('end', $start+600, $offline);
    foreach (['x','x','y'] as $id) {
        check($send($id, $start, $payload)[0] === 204, 'notification');
    }
    $events = loadJson('events.json');
    check(count($events['streams']) === 1, 'duplicate');
    $events['streams'][76] = ['start'=>$start-900, 'lastLive'=>$start-400];
    $events['offline'][] = $start-301;
    $events['streams'][78] = ['start'=>$now-1, 'lastLive'=>$now+599];
    $plan = episodes($events, 0, $now+900);
    check($plan[76]['status'] === 'short' && $plan[77]['due'] === $now && $plan[78]['status'] === 'reconnect', 'first qualified anchor');
    check(episodes($events, $start+1, $now)[77]['due'] === null, 'no activation backlog');
    $events['streams'][78] = ['start'=>$now, 'lastLive'=>$now+600];
    check(episodes($events, 0, $now+600)[78]['due'] === $now+43200, 'new episode at threshold');
    check($send('rev', $now, ['subscription'=>$sub], 'revocation')[0] === 204, 'revocation');

    touch('inbox.lock');
    check(str_contains(report(readInbox('.'), $start, $now)['plain'], 'No new requests'), 'empty');
    $rows = [];
    foreach ([$now-604801,$now-604800,$now-2,$now-1,$now] as $i=>$t) {
        $rows[] = ['time'=>$t,'model'=>['out','!become Rain-bird','rain bird','<kite>','out'][$i],
            'details'=>"a@example.org https://example.org +1-222-444-7777 \u{202E}<img>"];
    }
    saveJson('inbox.json', $rows);
    $r = report(readInbox('.'), $start, $now+172800);
    check($r['count'] === 3 && $r['models'] === 2 && str_contains($r['plain'], '2 × Rain-bird'), 'late window and grouping');
    check(!str_contains($r['html'], '<img>') && !str_contains($r['plain'], 'example.org')
        && !str_contains($r['plain'], '7777') && str_contains($r['html'], '&lt;kite&gt;'), 'untrusted text');
    check(synthetic($now)['count'] === 4, 'synthetic');
    $mail = ['show'=>'s@example.org','producer'=>'p@example.org'];
    $ledger = [];
    $sent = [];
    $submit = function ($to, $mime) use (&$sent) {
        $sent[] = $to;
        check(str_contains($mime, "To: <$to>") && str_contains($mime, 'multipart/alternative'), 'mime');
        return count($sent) === 2 ? ['retry','data-451'] : ['accepted','receipt'];
    };
    $save = fn($data) => saveJson('ledger.json', $data);
    foreach ([-1,0,0,299,300,3600] as $delay) {
        deliver($ledger, 'stream-77', $start, $now+$delay, $mail, fn()=>$r, $submit, $save);
        check(count($sent) === ($delay < 0 ? 0 : ($delay < 300 ? 2 : 3)), 'early or repeated send');
    }
    check($sent === [$mail['show'],$mail['producer'],$mail['producer']], 'partial retry');
    $unknown = fn()=>['uncertain','data-0'];
    deliver($ledger, 'stream-78', $start, $now, $mail, fn()=>$r, $unknown, $save);
    deliver($ledger, 'stream-78', $start, $now+600, $mail, fn()=>$r, $submit, $save);
    check(count($sent) === 3, 'ambiguous held');
    retryDelivery($ledger, ['worker.php','retry-confirmed-unsent','stream-78','show']);
    deliver($ledger, 'stream-78', $start, $now+601, $mail, fn()=>$r, $submit, $save);
    check(count($sent) === 4 && end($sent) === $mail['show'], 'manual single recipient');
    $interrupted = function () { throw new RuntimeException('simulated crash'); };
    try {
        deliver($ledger, 'stream-79', $start, $now, $mail, fn()=>$r, $interrupted, $save);
    } catch (RuntimeException) {
        check(loadJson('ledger.json')['stream-79']['show']['status'] === 'uncertain', 'write ahead');
    }
    $reply = fopen('php://memory', 'r+');
    fwrite($reply, "250-server\r\n250 OK id=Fgh-22-3\r\n");
    rewind($reply);
    check(smtpReply($reply) === [250,'Fgh-22-3'], 'queue id');
    copy(__DIR__.'/../digest/worker.php', 'worker.php');
    $lock = fopen('worker.lock', 'c');
    check(flock($lock, LOCK_EX), 'hold lock');
    $other = proc_open([PHP_BINARY, 'worker.php'], [], $pipes);
    check(proc_close($other) === 1 && !is_file('health.json'), 'concurrent worker excluded');
    fclose($lock);
    $solo = proc_open([PHP_BINARY, 'worker.php'], [], $pipes);
    check(proc_close($solo) === 0 && loadJson('health.json')['peakBytes'] > 0, 'worker diagnostics');
    file_put_contents('service.php', '<?php throw new RuntimeException("do not log this text");');
    $failed = proc_open([PHP_BINARY, 'worker.php'], [], $pipes);
    check(proc_close($failed) === 1 && loadJson('health.json')['status'] === 'error'
        && !str_contains(file_get_contents('failures.log'), 'do not log'), 'private failure');
    echo "Model digest fixtures passed.\n";
} finally {
    chdir($cwd);
    foreach (glob($tmp.'/*') as $file) {
        unlink($file);
    }
    rmdir($tmp);
}
