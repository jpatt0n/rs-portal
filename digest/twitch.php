<?php
declare(strict_types=1);

require_once __DIR__.'/events.php';

function api(string $url, array $headers, ?string $body = null): array
{
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_HTTPHEADER=>$headers, CURLOPT_RETURNTRANSFER=>true,
        CURLOPT_CONNECTTIMEOUT=>4, CURLOPT_TIMEOUT=>12]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    }
    $raw = curl_exec($ch);
    return [curl_getinfo($ch, CURLINFO_RESPONSE_CODE), is_string($raw) ? json_decode($raw, true) : null];
}

// Use only the website credentials. Never modify the homepage status cache.
function helix(string $resource, ?array $post = null): array
{
    $app = loadJson('../.rs-helix/client.json');
    $token = is_file('token.json') ? loadJson('token.json') : [];
    for ($attempt = 0; $attempt < 2; ++$attempt) {
        if (($token['expires'] ?? 0) <= time()+120 || $token['client'] !== $app['id']) {
            [$code, $auth] = api('https://id.twitch.tv/oauth2/token', [], http_build_query([
                'client_id'=>$app['id'], 'client_secret'=>$app['secret'], 'grant_type'=>'client_credentials',
            ]));
            if ($code !== 200 || empty($auth['access_token']) || empty($auth['expires_in'])) {
                throw new RuntimeException('Twitch authorization failed');
            }
            $token = ['client'=>$app['id'], 'value'=>$auth['access_token'], 'expires'=>time()+$auth['expires_in']];
            saveJson('token.json', $token);
        }
        [$code, $data] = api('https://api.twitch.tv/helix/'.$resource,
            ['Client-Id: '.$app['id'], 'Authorization: Bearer '.$token['value'], 'Content-Type: application/json'],
            $post === null ? null : json_encode($post, JSON_THROW_ON_ERROR));
        if ($code === 401) {
            $token = [];
            continue;
        }
        if ($code !== ($post ? 202 : 200) || !is_array($data['data'] ?? null)) {
            throw new RuntimeException('Twitch HTTP '.$code);
        }
        return $data;
    }
    throw new RuntimeException('Twitch authorization rejected');
}

function configureWebhook(): array
{
    if (!is_file('webhook.json')) {
        $user = helix('users?login='.CHANNEL)['data'][0] ?? [];
        if (($user['login'] ?? '') !== CHANNEL || !ctype_digit($user['id'] ?? '')) {
            throw new RuntimeException('Channel unavailable');
        }
        saveJson('webhook.json', ['channel'=>$user['id'], 'secret'=>bin2hex(random_bytes(32))]);
    }
    return loadJson('webhook.json');
}

function reconcileTopics(array $config): array
{
    $found = [];
    $cursor = '';
    do {
        $page = helix('eventsub/subscriptions?user_id='.$config['channel']
            . ($cursor === '' ? '' : '&after='.rawurlencode($cursor)));
        foreach ($page['data'] as $sub) {
            if (in_array($sub['type'], TOPICS, true) && $sub['version'] === '1'
                && ($sub['condition']['broadcaster_user_id'] ?? '') === $config['channel']
                && ($sub['transport']['callback'] ?? '') === CALLBACK
                && in_array($sub['status'], ['enabled','webhook_callback_verification_pending'], true)) {
                $found[$sub['type']] = $sub['status'];
            }
        }
        $cursor = $page['pagination']['cursor'] ?? '';
    } while ($cursor !== '');
    foreach (TOPICS as $topic) {
        if (!isset($found[$topic])) {
            $created = helix('eventsub/subscriptions', [
                'type'=>$topic, 'version'=>'1', 'condition'=>['broadcaster_user_id'=>$config['channel']],
                'transport'=>['method'=>'webhook', 'callback'=>CALLBACK, 'secret'=>$config['secret']],
            ]);
            $found[$topic] = $created['data'][0]['status'];
        }
    }
    return $found;
}

function pollStream(array $config): void
{
    $seen = time();
    $streams = helix('streams?type=live&user_login='.CHANNEL)['data'];
    if ($streams && (count($streams) !== 1 || ($streams[0]['user_id'] ?? '') !== $config['channel'])) {
        throw new RuntimeException('Unexpected stream');
    }
    changeEvents(function (&$events) use ($streams, $seen) {
        if ($streams) {
            rememberStream($events, $streams[0], $seen, true);
        }
        $events['poll'] = ['at'=>$seen, 'live'=>(bool)$streams];
    });
}
