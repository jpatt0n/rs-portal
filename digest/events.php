<?php
declare(strict_types=1);

const CALLBACK = 'https://renderedsenseless.com/twitch-online.php';
const CHANNEL = 'renderedsenseless';
const TOPICS = ['stream.online', 'stream.offline'];

function loadJson(string $path): array
{
    $raw = file_get_contents($path);
    if ($raw === false) {
        throw new RuntimeException('Read failed');
    }
    return json_decode($raw, true, 32, JSON_THROW_ON_ERROR);
}

function saveJson(string $path, array $data): void
{
    $bytes = json_encode($data, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT);
    $stream = fopen($path.'.new', 'wb');
    if (!$stream || fwrite($stream, $bytes) !== strlen($bytes) || !fsync($stream)
        || !fclose($stream) || !rename($path.'.new', $path)) {
        throw new RuntimeException('Write failed');
    }
}

// A short shared transaction for the webhook and cron. Never call the network here.
function changeEvents(callable $change): void
{
    $lock = fopen('events.lock', 'c');
    if (!$lock || !flock($lock, LOCK_EX)) {
        throw new RuntimeException('Lock failed');
    }
    try {
        $events = is_file('events.json') ? loadJson('events.json')
            : ['streams'=>[], 'offline'=>[], 'messages'=>[], 'topics'=>[]];
        $change($events);
        saveJson('events.json', $events);
    } finally {
        fclose($lock);
    }
}

function utcSeconds(mixed $stamp): int
{
    if (!is_string($stamp) || !preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/D', $stamp)
        || ($t = strtotime($stamp)) === false) {
        throw new InvalidArgumentException();
    }
    return $t;
}

function rememberStream(array &$events, array $event, int $seen, bool $poll): void
{
    $id = $event['id'] ?? '';
    $start = utcSeconds($event['started_at'] ?? null);
    if (!is_string($id) || !ctype_digit($id) || $start > $seen + 60 || ($event['type'] ?? '') !== 'live') {
        throw new InvalidArgumentException();
    }
    $events['streams'][$id] ??= ['start'=>$start, 'seen'=>$seen, 'lastLive'=>$start];
    if ($poll) {
        $events['streams'][$id]['lastLive'] = max($seen, $events['streams'][$id]['lastLive']);
    } else {
        $events['streams'][$id]['online'] = $seen;
    }
}

function webhook(array $config, array $headers, string $body, int $now): array
{
    $id = $headers['HTTP_TWITCH_EVENTSUB_MESSAGE_ID'] ?? '';
    $timestamp = $headers['HTTP_TWITCH_EVENTSUB_MESSAGE_TIMESTAMP'] ?? '';
    $signature = $headers['HTTP_TWITCH_EVENTSUB_MESSAGE_SIGNATURE'] ?? '';
    $type = $headers['HTTP_TWITCH_EVENTSUB_MESSAGE_TYPE'] ?? '';
    if ($id === '' || strlen($id) > 256 || strlen($body) > 65536 || strlen($config['secret']) < 32
        || !hash_equals('sha256='.hash_hmac('sha256', $id.$timestamp.$body, $config['secret']), $signature)
        || abs($now - ($at = utcSeconds($timestamp))) > 600) {
        return [403, ''];
    }
    $payload = json_decode($body, true, 16);
    $sub = $payload['subscription'] ?? [];
    $topic = $sub['type'] ?? '';
    if (!in_array($topic, TOPICS, true) || ($sub['version'] ?? '') !== '1'
        || ($sub['condition']['broadcaster_user_id'] ?? '') !== $config['channel']
        || ($sub['transport']['method'] ?? '') !== 'webhook'
        || ($sub['transport']['callback'] ?? '') !== CALLBACK) {
        return [403, ''];
    }
    $event = $payload['event'] ?? [];
    switch ($type) {
        case 'webhook_callback_verification':
            if (!is_string($payload['challenge'] ?? null) || $payload['challenge'] === '') {
                return [400, ''];
            }
            break;
        case 'notification':
            if (($event['broadcaster_user_id'] ?? '') !== $config['channel'] || ($sub['status'] ?? '') !== 'enabled') {
                return [403, ''];
            }
            break;
        case 'revocation':
            break;
        default:
            return [400, ''];
    }
    changeEvents(function (&$events) use ($id, $at, $now, $type, $topic, $sub, $event) {
        $events['messages'] = array_filter($events['messages'], fn($t) => $t >= $now - 600);
        if (isset($events['messages'][$id])) {
            return;
        }
        $events['messages'][$id] = $at;
        $events['topics'][$topic] = ['at'=>$at, 'message'=>$type, 'status'=>$sub['status'] ?? 'unknown'];
        if ($type === 'notification') {
            if ($topic === 'stream.online') {
                rememberStream($events, $event, $at, false);
            } else {
                // stream.offline has no stream ID or end time. Match by event time at planning.
                $events['offline'][] = $at;
            }
        }
    });
    return $type === 'webhook_callback_verification' ? [200, $payload['challenge']] : [204, ''];
}

// Rebuild from event time so delayed and reordered notifications cannot move a cutoff.
function episodes(array $events, int $enabledSince, int $now): array
{
    $streams = $events['streams'];
    uasort($streams, fn($a, $b) => $a['start'] <=> $b['start']);
    $ends = $events['offline'];
    sort($ends);
    $starts = array_column($streams, 'start');
    $result = [];
    $next = 0;
    $i = 0;
    foreach ($streams as $id => $stream) {
        $start = $stream['start'];
        $until = $starts[++$i] ?? PHP_INT_MAX;
        $end = null;
        foreach ($ends as $t) {
            if ($t >= $start && $t <= $until) {
                $end = $t;
                break;
            }
        }
        $proof = max($stream['lastLive'], $end ?? 0);
        if ($start < $enabledSince) {
            $status = 'before activation';
        } elseif ($proof < $start + 600) {
            $status = $end !== null ? 'short' : ($now >= $start + 43200 ? 'unconfirmed' : 'observing');
        } elseif ($start < $next) {
            $status = 'reconnect';
        } else {
            $status = 'qualified';
            $next = $start + 43200;
        }
        $result[$id] = ['start'=>$start, 'status'=>$status, 'due'=>$status === 'qualified' ? $next : null];
    }
    return $result;
}
