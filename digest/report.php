<?php
declare(strict_types=1);

// Mirrors Lawgiven Tools/Broadcast/ModelGuide/web/digest.mjs, with a mobile HTML alternative.
function viewerText(string $text): string
{
    if (class_exists(Normalizer::class)) {
        $text = Normalizer::normalize($text, Normalizer::FORM_KC);
    }
    return preg_replace(
        ['/\S+@\S+\.\S+/u', '~(?:https?://|www\.)\S+~iu', '/(?:\+?\d[\s().-]*){10,}/u'],
        ['[email removed]', '[link removed]', '[number removed]'],
        trim(preg_replace('/[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/u', ' ', $text))
    );
}

function groupKey(string $text): string
{
    $key = trim(preg_replace('/[^\p{L}\p{N}\p{So}]+/u', ' ', mb_strtolower($text, 'UTF-8')));
    return $key === '' ? $text : $key;
}

function report(array $rows, int $start, int $now): array
{
    $due = $start + 43200;
    $from = $due - 7 * 86400;
    if ($now < $due || $from <= $now - 30 * 86400) {
        throw new RuntimeException('Outside reporting window');
    }
    $groups = [];
    $count = 0;
    foreach ($rows as $row) {
        if (!is_int($row['time'] ?? null) || !is_string($row['model'] ?? null)
            || !is_string($row['details'] ?? '')) {
            throw new RuntimeException('Invalid inbox record');
        }
        if ($row['time'] < $from || $row['time'] >= $due) {
            continue;
        }
        $model = preg_replace('/^!become\s+/i', '', viewerText($row['model']));
        if ($model === '') {
            continue;
        }
        $key = groupKey($model);
        $groups[$key] ??= ['model'=>$model, 'count'=>0, 'notes'=>[]];
        ++$groups[$key]['count'];
        ++$count;
        $note = viewerText($row['details'] ?? '');
        if ($note !== '') {
            $k = groupKey($note);
            $groups[$key]['notes'][$k] ??= ['text'=>$note, 'count'=>0];
            ++$groups[$key]['notes'][$k]['count'];
        }
    }
    usort($groups, fn($a, $b) => $b['count'] <=> $a['count'] ?: strcasecmp($a['model'], $b['model']));
    $zone = new DateTimeZone('America/Chicago');
    $date = fn($t, $fmt='M j, Y g:i a T') => (new DateTimeImmutable('@'.$t))->setTimezone($zone)->format($fmt);
    $escape = fn($s) => htmlspecialchars($s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $models = count($groups);
    $subject = 'Rendered Senseless model requests | ' . $date($start, 'Y-m-d');
    $episode = 'Stream started ' . $date($start);
    $range = $date($from) . ' to ' . $date($due) . ' (end excluded)';
    $total = $count . ($count === 1 ? ' request' : ' requests') . ' for ' . $models . ($models === 1 ? ' model' : ' models');
    $lines = ['Rendered Senseless audience requests', $episode, $range, '', $total, ''];
    $html = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>'
        . '<body style="margin:0;background:#f3f2ed;color:#17252a;font:16px/1.5 Arial,sans-serif">'
        . '<div style="max-width:560px;margin:auto;background:white;overflow-wrap:anywhere">'
        . '<div style="background:#112d31;color:white;padding:24px"><b style="color:#92f5cb;letter-spacing:2px">RENDERED SENSELESS</b>'
        . '<h1 style="font-size:26px;margin:8px 0">Audience model requests</h1>'
        . "$episode</div><div style=\"padding:20px\"><strong style=\"font-size:21px\">$total</strong>"
        . "<div style=\"font-size:14px;color:#526165\">$range</div>";
    foreach ($groups as $g) {
        $heading = $g['count'] . ' × ' . $g['model'];
        $lines[] = $heading;
        $html .= '<div style="border-top:1px solid #d6e4df;margin-top:16px;padding-top:14px"><strong style="font-size:18px;color:#00624d">'
            . $escape($heading) . '</strong>';
        $notes = $g['notes'];
        usort($notes, fn($a, $b) => $b['count'] <=> $a['count']);
        $bullets = [];
        foreach (array_slice($notes, 0, 3) as $note) {
            $s = $note['text'];
            $bullets[] = (mb_strlen($s, 'UTF-8') > 150 ? mb_substr($s, 0, 147, 'UTF-8').'…' : $s)
                . ($note['count'] > 1 ? ' ('.$note['count'].' mentions)' : '');
        }
        if (count($notes) > 3) {
            $bullets[] = '+' . (count($notes) - 3) . ' more in the private inbox';
        }
        foreach ($bullets as $bullet) {
            $lines[] = '  • ' . $bullet;
            $html .= '<div style="margin-top:5px">• ' . $escape($bullet) . '</div>';
        }
        $lines[] = '';
        $html .= '</div>';
    }
    if (!$count) {
        $lines[] = 'No new requests this week.';
        $html .= '<p>No new requests this week.</p>';
    }
    $footer = 'Viewer submissions are grouped by name. Similar ideas may appear separately.';
    $lines[] = $footer;
    $html .= '<p style="color:#526165;font-size:13px">'.$footer.'</p></div></div></body></html>';
    $plain = implode("\r\n", $lines);
    return compact('subject', 'plain', 'html', 'count', 'models', 'due', 'from');
}
