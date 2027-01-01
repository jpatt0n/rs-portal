<?php
declare(strict_types=1);

// Local only. Exercise the catalog's maximum inbox with distinct long model names.
require __DIR__.'/../digest/service.php';

$now = time();
$start = $now - 43200;
$rows = [];
$stress = !in_array('--typical', $argv, true);
$size = $stress ? 6000 : 100;
for ($i = 0; $i < $size; ++$i) {
    $rows[] = [
        'time'=>$start,
        'model'=>sprintf('Model %04d', $i).($stress ? str_repeat('🌙', 90) : ''),
        'details'=>$stress ? str_repeat('🌙', 500) : 'A soft green coat with a white stripe.',
    ];
}
$bytes = json_encode($rows, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
unset($rows);
$begin = hrtime(true);
$rows = json_decode($bytes, true, 16, JSON_THROW_ON_ERROR);
$inboxSize = strlen($bytes);
unset($bytes);
$decoded = hrtime(true);
$result = report($rows, $start, $now);
unset($rows);
if ($result['models'] !== $size || $result['count'] !== $size) {
    throw new RuntimeException('Lost requests');
}
$mail = message($result, 'test@example.org', 'test@example.org', 'test-01@example.org');
printf("$size models, %.2f MiB raw, %.1f ms decode, %.1f ms total, %.2f MiB peak, %.2f MiB MIME\n",
    $inboxSize/1048576, ($decoded-$begin)/1e6, (hrtime(true)-$begin)/1e6,
    memory_get_peak_usage(true)/1048576, strlen($mail)/1048576);
