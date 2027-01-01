<?php
declare(strict_types=1);

require_once __DIR__.'/report.php';

function message(array $report, string $to, string $reply, string $messageId): string
{
    foreach ([$to, $reply, $messageId] as $address) {
        if (!filter_var($address, FILTER_VALIDATE_EMAIL) || preg_match('/[\r\n<>]/', $address)) {
            throw new InvalidArgumentException('Invalid address');
        }
    }
    $boundary = 'rs_'.bin2hex(random_bytes(12));
    $lines = [
        'From: Rendered Senseless <model-requests@renderedsenseless.com>',
        "To: <$to>", "Reply-To: <$reply>", "Message-ID: <$messageId>",
        'Date: '.gmdate(DATE_RFC2822), 'Subject: '.$report['subject'],
        'MIME-Version: 1.0', 'Content-Type: multipart/alternative; boundary="'.$boundary.'"', ''
    ];
    foreach (['plain','html'] as $format) {
        $lines[] = '--'.$boundary;
        $lines[] = "Content-Type: text/$format; charset=UTF-8";
        $lines[] = 'Content-Transfer-Encoding: base64';
        $lines[] = '';
        $lines[] = chunk_split(base64_encode($report[$format]));
    }
    $lines[] = '--'.$boundary.'--';
    return implode("\r\n", $lines)."\r\n";
}

function smtpReply($input): array
{
    do {
        $line = fgets($input, 2048);
        if (!$line || !preg_match('/^(\d{3})([ -])/', $line, $match)) {
            return [0, ''];
        }
    } while ($match[2] === '-');
    return [(int)$match[1], preg_match('/\bid=([A-Za-z0-9-]+)/', $line, $m) ? $m[1] : ''];
}

function writeAll($output, string $bytes): bool
{
    for ($i = 0; $i < strlen($bytes); $i += $written) {
        $written = fwrite($output, substr($bytes, $i, 65536));
        if (!$written) {
            return false;
        }
    }
    return true;
}

// Speak SMTP directly to the account's local MTA. Never log a reply or a recipient.
function submitLocal(string $to, string $mime): array
{
    $process = proc_open(['/usr/sbin/sendmail', '-bs'],
        [['pipe','r'], ['pipe','w'], ['file','/dev/null','a']], $pipes);
    if (!is_resource($process)) {
        return ['retry', 'launch'];
    }
    [$out, $in] = $pipes;
    try {
        foreach ([''=>220, 'EHLO renderedsenseless.com'=>250,
            'MAIL FROM:<model-requests@renderedsenseless.com>'=>250, "RCPT TO:<$to>"=>250, 'DATA'=>354] as $cmd=>$expected) {
            if ($cmd !== '' && !writeAll($out, $cmd."\r\n")) {
                return ['retry', 'command'];
            }
            [$code] = smtpReply($in);
            if ($code !== $expected) {
                return ['retry', "envelope-$code"];
            }
        }
        if (!writeAll($out, preg_replace('/^\./m', '..', $mime)) || !writeAll($out, ".\r\n")) {
            return ['uncertain', 'write'];
        }
        [$code, $receipt] = smtpReply($in);
        if ($code === 250) {
            return ['accepted', $receipt ?: 'smtp-250'];
        }
        return [$code >= 400 && $code < 600 ? 'retry' : 'uncertain', "data-$code"];
    } finally {
        fclose($out);
        fclose($in);
        proc_close($process);
    }
}

function readInbox(string $directory): array
{
    $lock = fopen($directory.'/inbox.lock', 'r');
    if (!$lock || !flock($lock, LOCK_SH)) {
        throw new RuntimeException('Inbox unavailable');
    }
    try {
        // The catalog creates inbox.json only after the first submission.
        $rows = is_file($directory.'/inbox.json') ? loadJson($directory.'/inbox.json') : [];
        if (!array_is_list($rows)) {
            throw new RuntimeException('Invalid inbox');
        }
        return $rows;
    } finally {
        fclose($lock);
    }
}

// The worker lock spans all attempts. A crash after committing "uncertain" requires review.
function deliver(array &$ledger, string $key, int $start, int $now, array $addresses, callable $build,
    callable $send, callable $save): void
{
    if ($now < $start + 43200) {
        return;
    }
    $summary = null;
    foreach (['show','producer'] as $role) {
        $id = "rs-$key-$role@renderedsenseless.com";
        $item = $ledger[$key][$role] ?? ['status'=>'pending', 'attempts'=>0, 'messageId'=>$id];
        switch ($item['status']) {
            case 'accepted':
            case 'uncertain':
            case 'held':
                continue 2;
            case 'retry':
                if ($item['next'] > $now) {
                    continue 2;
                }
                break;
            case 'pending':
                break;
            default:
                throw new RuntimeException('Invalid receipt state');
        }
        if ($now >= $start + 43200 + 23 * 86400) {
            $item['status'] = 'held';
            $item['reason'] = 'retention';
            $ledger[$key][$role] = $item;
            $save($ledger);
            continue;
        }
        $summary ??= $build();
        $mime = message($summary, $addresses[$role], $addresses['show'], $id);
        ++$item['attempts'];
        $item['at'] = $now;
        $item['status'] = 'uncertain';
        unset($item['next'], $item['reason']);
        $ledger[$key][$role] = $item;
        $save($ledger);
        [$status, $reason] = $send($addresses[$role], $mime);
        $item['status'] = $status;
        $item['history'][] = [$now, $status, $reason];
        if ($status === 'retry') {
            $delay = [300, 900, 3600, 10800, 21600][$item['attempts'] - 1] ?? null;
            if ($delay === null) {
                $item['status'] = 'held';
            } else {
                $item['next'] = $now + $delay;
            }
        }
        $ledger[$key][$role] = $item;
        $save($ledger);
    }
}
