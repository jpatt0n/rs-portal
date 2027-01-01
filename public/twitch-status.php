<?php
declare(strict_types=1);

// Only this fixed public channel is queryable. No request parameter goes to Twitch.
const RS_CHANNEL = 'renderedsenseless';
const RS_OAUTH = 'https://id.twitch.tv/oauth2/token';
const RS_STREAMS = 'https://api.twitch.tv/helix/streams?type=live&user_login=' . RS_CHANNEL;

function twitchRequest(string $url, array $headers, ?array $form = null): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CONNECTTIMEOUT => 2,
        CURLOPT_TIMEOUT => 4,
    ]);
    if ($form !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($form));
    }
    $body = curl_exec($ch);
    return [curl_getinfo($ch, CURLINFO_RESPONSE_CODE), is_string($body) ? json_decode($body) : null];
}

function streamStatus(mixed $body): string
{
    if (!is_array($body->data ?? null)) {
        throw new RuntimeException('Unexpected streams response');
    }
    if ($body->data === []) {
        return 'offline';
    }
    $first = $body->data[0];
    if (count($body->data) === 1 && ($first->type ?? null) === 'live'
        && ($first->user_login ?? null) === RS_CHANNEL) {
        return 'live';
    }
    throw new RuntimeException('Unexpected stream');
}

// Renew once on a rejected token. A malformed response or outage is never an offline signal.
function queryTwitch(object $app, object $cache, callable $request): string
{
    for ($attempt = 0; $attempt < 2; ++$attempt) {
        if (empty($cache->token) || ($cache->expires ?? 0) <= time() + 120) {
            [$code, $auth] = $request(RS_OAUTH, [], [
                'client_id' => $app->id,
                'client_secret' => $app->secret,
                'grant_type' => 'client_credentials',
            ]);
            if ($code !== 200 || !is_string($auth->access_token ?? null)
                || $auth->access_token === '' || !is_int($auth->expires_in ?? null)
                || $auth->expires_in <= 0) {
                throw new RuntimeException('Authentication unavailable');
            }
            $cache->token = $auth->access_token;
            $cache->expires = time() + $auth->expires_in;
        }
        [$code, $body] = $request(RS_STREAMS, [
            'Client-Id: ' . $app->id,
            'Authorization: Bearer ' . $cache->token,
        ]);
        if ($code === 200) {
            return streamStatus($body);
        }
        if ($code !== 401) {
            break;
        }
        unset($cache->token, $cache->expires);
    }
    throw new RuntimeException('Stream check failed');
}

function cachedStatus(string $directory, callable $request): array
{
    $app = json_decode((string)file_get_contents($directory . '/client.json'));
    if (empty($app->id) || empty($app->secret)) {
        throw new RuntimeException('Not configured');
    }
    // Serialize refreshes across workers. Cache lives next to the credentials, outside the site.
    $fp = fopen($directory . '/status.json', 'c+');
    if (!$fp || !flock($fp, LOCK_EX)) {
        throw new RuntimeException('Cache unavailable');
    }
    try {
        $cache = json_decode((string)stream_get_contents($fp));
        if (!is_object($cache) || ($cache->id ?? null) !== $app->id) {
            $cache = (object)['id' => $app->id];
        }
        if (($cache->next ?? 0) <= time()) {
            try {
                $cache->status = queryTwitch($app, $cache, $request);
            } catch (Throwable) {
                $cache->status = 'unavailable';
            }
            $cache->checkedAt = time();
            $cache->next = $cache->checkedAt + ($cache->status === 'unavailable' ? 10 : 25);
            $bytes = json_encode($cache, JSON_THROW_ON_ERROR);
            rewind($fp);
            if (!ftruncate($fp, 0) || fwrite($fp, $bytes) !== strlen($bytes) || !fflush($fp)) {
                throw new RuntimeException('Cache write failed');
            }
        }
        return ['status' => $cache->status, 'checkedAt' => $cache->checkedAt];
    } finally {
        fclose($fp);
    }
}

if (PHP_SAPI === 'cli') {
    return;
}
ini_set('display_errors', '0');
ini_set('zend.exception_ignore_args', '1');
umask(0077);
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
if (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'HEAD'], true)) {
    header('Allow: GET, HEAD');
    http_response_code(405);
    exit;
}
try {
    $public = cachedStatus(dirname(__DIR__) . '/.rs-helix', 'twitchRequest');
} catch (Throwable) {
    $public = ['status' => 'unavailable'];
}
if ($public['status'] === 'unavailable') {
    http_response_code(503);
    header('Retry-After: 10');
}
echo json_encode($public);
