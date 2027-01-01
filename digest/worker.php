<?php
declare(strict_types=1);

// The CLI entry point is installed only in the private directory.
if (PHP_SAPI !== 'cli') {
    exit(1);
}
umask(0077);
ini_set('display_errors', '0');
ini_set('log_errors', '0');
ini_set('zend.exception_ignore_args', '1');
chdir(__DIR__);
$lock = fopen('worker.lock', 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
    exit(1);
}

$begin = hrtime(true);
$health = [
    'memoryLimit' => ini_get('memory_limit'),
    'utc' => gmdate('c'),
    'php' => PHP_VERSION,
    'curl' => extension_loaded('curl'),
    'mbstring' => extension_loaded('mbstring'),
    'intl' => extension_loaded('intl'),
    'sendmail' => is_executable('/usr/sbin/sendmail'),
    'process' => function_exists('proc_open'),
    'socket' => function_exists('stream_socket_client'),
    'status' => 'staging',
];
// Keep a little space for recording a fatal error without its message or arguments.
$reserve = str_repeat(' ', 65536);
register_shutdown_function(function () use (&$health, $begin, &$reserve, $lock) {
    $reserve = null;
    $last = error_get_last();
    if ($last && in_array($last['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR, E_USER_ERROR], true)) {
        $health['status'] = 'error';
        $health['location'] = basename($last['file']).':'.$last['line'];
        $health['type'] = 'fatal-'.$last['type'];
    }
    if ($health['status'] === 'error') {
        file_put_contents('failures.log', gmdate('c').' worker '.$health['type'].' '.$health['location']."\n", FILE_APPEND | LOCK_EX);
    }
    $health['elapsedMs'] = round((hrtime(true)-$begin)/1e6, 1);
    $health['peakBytes'] = memory_get_peak_usage(true);
    $bytes = json_encode($health, JSON_THROW_ON_ERROR);
    if (file_put_contents('health.tmp', $bytes) === strlen($bytes)) {
        rename('health.tmp', 'health.json');
    }
    flock($lock, LOCK_UN);
});
try {
    if (is_file('service.php')) {
        require 'service.php';
        $health['status'] = runService($argv);
    }
} catch (Throwable $error) {
    // Exception text and arguments can contain credentials or viewer data.
    $health['status'] = 'error';
    $health['location'] = basename($error->getFile()) . ':' . $error->getLine();
    $health['type'] = get_class($error);
}
exit($health['status'] === 'error' ? 1 : 0);
