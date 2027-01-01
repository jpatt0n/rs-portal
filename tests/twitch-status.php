<?php
declare(strict_types=1);

require __DIR__ . '/../public/twitch-status.php';

function check(bool $ok, string $why): void
{
    if (!$ok) {
        throw new RuntimeException($why);
    }
}

function rejects(callable $query, string $why): void
{
    try {
        $query();
    } catch (RuntimeException) {
        return;
    }
    throw new RuntimeException($why);
}

$offline = (object)['data' => []];
$live = (object)['data' => [(object)['type'=>'live', 'user_login'=>RS_CHANNEL]]];
check(streamStatus($live) === 'live', 'live stream');
check(streamStatus($offline) === 'offline', 'empty streams');
foreach ([null, (object)[], (object)['data' => (object)[]],
    (object)['data' => [null]], (object)['data' => [(object)['type'=>'live', 'user_login'=>'other']]]] as $bad) {
    rejects(fn() => streamStatus($bad), 'Malformed stream reported as offline');
}

$app = (object)['id' => 'fixture', 'secret' => 'fixture-secret'];
$cache = (object)[];
$events = [];
$auth = [200, (object)['access_token' => 'fixture-token', 'expires_in' => 900]];
$answers = [$auth, [200, $offline], [200, $live], [401, null], $auth, [200, $offline]];
$call = function ($url, $headers, $form = null) use (&$events, &$answers) {
    $events[] = $url;
    if ($url === RS_OAUTH) {
        check($form['grant_type'] === 'client_credentials', 'Wrong OAuth grant');
    } else {
        check($url === RS_STREAMS && in_array('Authorization: Bearer fixture-token', $headers),
            'Wrong stream or authorization');
    }
    return array_shift($answers);
};
check(queryTwitch($app, $cache, $call) === 'offline', 'Initial token');
check(queryTwitch($app, $cache, $call) === 'live', 'Use cached token');
check(queryTwitch($app, $cache, $call) === 'offline', 'Renew on 401');
check($events === [RS_OAUTH, RS_STREAMS, RS_STREAMS, RS_STREAMS, RS_OAUTH, RS_STREAMS],
    'Unexpected network requests');
$cache->expires = time() + 30;
$answers = [$auth, [200, $live]];
check(queryTwitch($app, $cache, $call) === 'live' && !$answers, 'Renew before expiry');
foreach ([429, 503] as $code) {
    rejects(fn() => queryTwitch($app, $cache, fn() => [$code, $offline]), 'Twitch outage');
}
$answers = [[401, null], $auth, [401, null]];
rejects(fn() => queryTwitch($app, $cache, $call), 'Repeated authorization error');
check(!isset($cache->token) && !$answers, 'Rejected token retained');
rejects(fn() => queryTwitch($app, $cache, fn() => [200, null]), 'Malformed token response');

$tmp = sys_get_temp_dir() . '/rs-status-' . bin2hex(random_bytes(8));
mkdir($tmp, 0700);
try {
    file_put_contents("$tmp/client.json", json_encode($app));
    $answers = [$auth, [200, $live]];
    $value = cachedStatus($tmp, $call);
    check(array_keys($value) === ['status', 'checkedAt'] && $value['status']==='live', 'Private data leak');
    check($value === cachedStatus($tmp, fn() => throw new RuntimeException('No cache')), 'Cache miss');
    $saved = json_decode(file_get_contents("$tmp/status.json"));
    $saved->next = time() - 1;
    file_put_contents("$tmp/status.json", json_encode($saved));
    $answers = [[503, null]];
    check(cachedStatus($tmp, $call)['status'] === 'unavailable', 'Stale status returned on failure');
} finally {
    foreach (['status.json', 'client.json'] as $file) {
        if (file_exists("$tmp/$file")) {
            unlink("$tmp/$file");
        }
    }
    rmdir($tmp);
}
echo "Twitch status fixtures passed.\n";
