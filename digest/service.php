<?php
declare(strict_types=1);

require_once __DIR__.'/twitch.php';
require_once __DIR__.'/delivery.php';

function failure(string $phase, Throwable $error): void
{
    $reason = preg_match('/^Twitch HTTP \d+$/D', $error->getMessage()) ? $error->getMessage() : get_class($error);
    file_put_contents('failures.log', gmdate('c')." $phase $reason ".basename($error->getFile()).':'
        .$error->getLine()."\n", FILE_APPEND | LOCK_EX);
}

function retryDelivery(array &$ledger, array $args): void
{
    [, $action, $key, $role] = $args;
    $item = $ledger[$key][$role] ?? [];
    if (!in_array($role, ['show','producer'], true)
        || !in_array($item['status'] ?? '', ['retry','held','uncertain'], true)
        || ($item['reason'] ?? '') === 'retention') {
        throw new RuntimeException('No retryable entry');
    }
    if ($action === 'confirm-received') {
        $item['status'] = 'accepted';
    } elseif ($action === 'retry-confirmed-unsent') {
        $item['status'] = 'pending';
    } else {
        throw new InvalidArgumentException();
    }
    $item['history'][] = [time(), 'manual', $action];
    $ledger[$key][$role] = $item;
    saveJson('receipts.json', $ledger);
}

function synthetic(int $now): array
{
    // No request inbox access. Exercise the same qualification and cutoff as production.
    $start = $now - 43260;
    $events = ['streams'=>[1=>['start'=>$start, 'lastLive'=>$start+600]], 'offline'=>[]];
    $episode = episodes($events, $start, $now)[1];
    if ($episode['status'] !== 'qualified' || $episode['due'] > $now) {
        throw new RuntimeException('Test plan failed');
    }
    $rows = [
        ['time'=>$start, 'model'=>'Moon Moth', 'details'=>'Soft blue wings'],
        ['time'=>$start+60, 'model'=>'!become moon-moth', 'details'=>'Soft blue wings'],
        ['time'=>$start+120, 'model'=>'Moon Moth', 'details'=>'A little lantern'],
        ['time'=>$start+180, 'model'=>'Roller Skating Teapot', 'details'=>'Red wheels'],
        ['time'=>$episode['due'], 'model'=>'Outside window', 'details'=>''],
    ];
    $report = report($rows, $start, $now);
    $report['subject'] = '[TEST] '.$report['subject'];
    $report['plain'] = "Delivery check with sample data\r\n".$report['plain'];
    $report['html'] = str_replace('Audience model requests', 'Delivery check · sample data', $report['html']);
    return $report;
}

function runService(array $args): string
{
    $now = time();
    $run = is_file('run.json') ? loadJson('run.json') : [];
    if (($run['status'] ?? '') === 'running') {
        failure('previous-run-incomplete', new RuntimeException());
    }
    $run['started'] = $now;
    $run['status'] = 'running';
    $run['failures'] = [];
    saveJson('run.json', $run);
    $phase = function (string $name, callable $work) use (&$run) {
        try {
            $work();
        } catch (Throwable $error) {
            failure($name, $error);
            $run['failures'][] = $name;
        }
    };
    $phase('poll', function () {
        pollStream(configureWebhook());
    });
    if (($run['checkTopics'] ?? 0) <= $now) {
        $phase('subscriptions', function () use (&$run, $now) {
            $run['topics'] = reconcileTopics(configureWebhook());
            $run['checkTopics'] = in_array('webhook_callback_verification_pending', $run['topics'], true)
                ? $now + 60 : $now + 3600;
        });
    }
    $phase('dispatch', function () use (&$run, $args, $now) {
        $ledger = is_file('receipts.json') ? loadJson('receipts.json') : [];
        if (count($args) !== 1) {
            if (count($args) !== 4) {
                throw new InvalidArgumentException();
            }
            retryDelivery($ledger, $args);
        }
        $save = fn($data) => saveJson('receipts.json', $data);
        // An approved one-off file has a fixed ID and expiry. It cannot enable real episodes.
        if (is_file('test.json')) {
            $test = loadJson('test.json');
            if (!preg_match('/^test-[a-z0-9-]{1,32}$/D', $test['id']) || !is_int($test['created'])) {
                throw new InvalidArgumentException();
            }
            if ($now >= $test['created'] && $now < $test['created'] + 3600) {
                deliver($ledger, $test['id'], $test['created']-43260, $now, loadJson('addresses.json'),
                    fn() => synthetic($test['created']), 'submitLocal', $save);
            }
        }
        $enabled = is_file('enabled');
        $since = $enabled ? filemtime('enabled') + 1 : 0;
        if ($enabled && $since < 2) {
            throw new RuntimeException('Activation time unavailable');
        }
        $run['enabledSince'] = $enabled ? $since : null;
        $schedule = episodes(loadJson('events.json'), $since, $now);
        saveJson('schedule.json', $schedule);
        if ($enabled) {
            foreach ($schedule as $id=>$episode) {
                if ($episode['status'] === 'qualified' && $episode['due'] <= $now && is_file('enabled')) {
                    $start = $episode['start'];
                    deliver($ledger, 'stream-'.$id, $start, $now, loadJson('addresses.json'),
                        fn() => report(readInbox('../.rs-model-requests'), $start, $now), 'submitLocal', $save);
                }
            }
        }
        $run['attention'] = [];
        foreach ($ledger as $key=>$roles) {
            foreach ($roles as $role=>$entry) {
                if ($entry['status'] !== 'accepted') {
                    $run['attention'][] = [$key, $role, $entry['status']];
                }
            }
        }
    });
    // A full, successful run is distinct from the latest attempt and its failure list.
    $run['finished'] = time();
    $run['status'] = $run['failures'] || !empty($run['attention']) ? 'attention' : 'ok';
    if ($run['status'] === 'ok') {
        $run['lastSuccess'] = $run['finished'];
    }
    saveJson('run.json', $run);
    return $run['status'];
}
