<?php
declare(strict_types=1);

ini_set('display_errors', '0');
ini_set('log_errors', '0');
ini_set('zend.exception_ignore_args', '1');
umask(0077);
header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: private, no-store');
header('X-Content-Type-Options: nosniff');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    http_response_code(405);
    exit;
}
try {
    $dir = dirname(__DIR__).'/.rs-digest';
    if (!chdir($dir) || (fileperms($dir) & 0777) !== 0700) {
        throw new RuntimeException();
    }
    require $dir.'/events.php';
    [$status, $reply] = webhook(loadJson('webhook.json'), $_SERVER,
        (string)file_get_contents('php://input', false, null, 0, 65537), time());
    http_response_code($status);
    echo $reply;
} catch (InvalidArgumentException) {
    http_response_code(400);
} catch (Throwable) {
    http_response_code(503);
}
