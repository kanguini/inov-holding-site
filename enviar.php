<?php
// Recebe os formulários do site (Contacto e Candidatura) e envia-os para geral@inovholding.com.
//
// O e-mail de inovholding.com está no Microsoft 365 (MX e SPF da Microsoft, SPF com -all).
// Por isso o envio é feito PELO PRÓPRIO Microsoft 365, através da Microsoft Graph
// (OAuth 2.0, credenciais de aplicação): a mensagem sai dos servidores da Microsoft e passa
// SPF/DMARC. Um envio a partir do servidor da Hostinger (mail()) falharia o SPF e seria rejeitado.
//
// As credenciais NÃO ficam no site: são lidas de um ficheiro fora do public_html, criado no
// Gestor de Ficheiros da Hostinger (passos em CONFIGURAR-ENVIO-M365.md):
//
//   /home/u701515205/domains/inovholding.com/graph-config.php
//
//   <?php return [
//       'tenant'        => 'ID-DO-DIRECTORIO (GUID)',
//       'client_id'     => 'ID-DA-APLICACAO (GUID)',
//       'client_secret' => 'VALOR-DO-SEGREDO',
//       'mailbox'       => 'geral@inovholding.com',
//   ];
//
// Sem esse ficheiro, responde {ok:false, motivo:'sem-config'} e o site abre uma mensagem já
// preenchida no programa de e-mail do visitante (ver submitForm no index.html).
declare(strict_types=1);

const DESTINO   = 'geral@inovholding.com';
const CV_MAX    = 3 * 1024 * 1024;   // a Graph aceita mensagens até ~4 MB com anexos em linha
const CV_TIPOS  = [
    'pdf'  => 'application/pdf',
    'doc'  => 'application/msword',
    'docx' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function responder(bool $ok, string $motivo = ''): never {
    http_response_code($ok ? 200 : ($motivo === 'sem-config' || $motivo === 'falha-envio' ? 503 : 400));
    echo json_encode(['ok' => $ok, 'motivo' => $motivo], JSON_UNESCAPED_UNICODE);
    exit;
}

/** POST HTTPS. Devolve [código HTTP, corpo]; código 0 se a ligação falhou. */
function http_post(string $url, string $corpo, array $cabecalhos): array {
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST           => true,
            CURLOPT_POSTFIELDS     => $corpo,
            CURLOPT_HTTPHEADER     => $cabecalhos,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT        => 25,
            CURLOPT_CONNECTTIMEOUT => 10,
        ]);
        $resp = curl_exec($ch);
        $cod  = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        if ($resp === false) error_log('Graph HTTP: ' . curl_error($ch));
        curl_close($ch);
        return [$cod, (string)$resp];
    }
    $ctx = stream_context_create(['http' => [
        'method' => 'POST', 'header' => implode("\r\n", $cabecalhos), 'content' => $corpo,
        'timeout' => 25, 'ignore_errors' => true,
    ]]);
    $resp = @file_get_contents($url, false, $ctx);
    $cod = 0;
    foreach ($http_response_header ?? [] as $h) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $h, $m)) $cod = (int)$m[1];
    }
    return [$cod, (string)$resp];
}

/** Envia pela Microsoft Graph (/users/{caixa}/sendMail). Devolve true se a Microsoft aceitou. */
function enviar_graph(array $cfg, string $assunto, string $corpo, string $responderPara, string $nome, ?array $anexo): bool {
    foreach (['tenant', 'client_id', 'client_secret', 'mailbox'] as $k) {
        if (empty($cfg[$k])) { error_log("Graph: falta '$k' no graph-config.php"); return false; }
    }

    [$cod, $resp] = http_post(
        'https://login.microsoftonline.com/' . rawurlencode($cfg['tenant']) . '/oauth2/v2.0/token',
        http_build_query([
            'grant_type'    => 'client_credentials',
            'client_id'     => $cfg['client_id'],
            'client_secret' => $cfg['client_secret'],
            'scope'         => 'https://graph.microsoft.com/.default',
        ]),
        ['Content-Type: application/x-www-form-urlencoded']
    );
    $token = json_decode($resp, true)['access_token'] ?? '';
    if ($cod !== 200 || $token === '') {
        $e = json_decode($resp, true);
        error_log("Graph token: HTTP $cod " . ($e['error'] ?? '') . ' ' . mb_substr((string)($e['error_description'] ?? ''), 0, 200));
        return false;
    }

    $mensagem = [
        'subject'      => $assunto,
        'body'         => ['contentType' => 'Text', 'content' => $corpo],
        'toRecipients' => [['emailAddress' => ['address' => DESTINO]]],
        'replyTo'      => [['emailAddress' => ['address' => $responderPara, 'name' => $nome]]],
    ];
    if ($anexo) {
        $mensagem['attachments'] = [[
            '@odata.type'  => '#microsoft.graph.fileAttachment',
            'name'         => $anexo['nome'],
            'contentType'  => $anexo['tipo'],
            'contentBytes' => base64_encode($anexo['dados']),
        ]];
    }
    [$cod, $resp] = http_post(
        'https://graph.microsoft.com/v1.0/users/' . rawurlencode($cfg['mailbox']) . '/sendMail',
        json_encode(['message' => $mensagem, 'saveToSentItems' => false], JSON_UNESCAPED_UNICODE),
        ['Authorization: Bearer ' . $token, 'Content-Type: application/json']
    );
    if ($cod !== 202) {
        $e = json_decode($resp, true)['error'] ?? [];
        error_log("Graph sendMail: HTTP $cod " . ($e['code'] ?? '') . ' ' . mb_substr((string)($e['message'] ?? ''), 0, 200));
        return false;
    }
    return true;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    responder(false, 'metodo');
}

// Armadilha para robôs: campo invisível que um humano nunca preenche.
if (!empty($_POST['company_website'])) {
    responder(true);
}

$linha = fn(string $k, int $max = 200): string =>
    mb_substr(trim(preg_replace('/[\r\n\t]+/', ' ', (string)($_POST[$k] ?? ''))), 0, $max);

$tipo     = ($_POST['tipo'] ?? '') === 'application' ? 'application' : 'contact';
$pt       = ($_POST['lang'] ?? '') === 'pt';
$nome     = $linha('name');
$email    = $linha('email');
$mensagem = mb_substr(trim(str_replace(["\r\n", "\r"], "\n", (string)($_POST['message'] ?? ''))), 0, 5000);

if ($nome === '' || $mensagem === '') responder(false, 'campos');
if (!filter_var($email, FILTER_VALIDATE_EMAIL)) responder(false, 'email');
if (empty($_POST['consent'])) responder(false, 'consentimento');

// CV (só nas candidaturas, opcional)
$anexo = null;
if ($tipo === 'application' && !empty($_FILES['cv']) && ($_FILES['cv']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE) {
    $f = $_FILES['cv'];
    if ($f['error'] !== UPLOAD_ERR_OK || $f['size'] > CV_MAX) responder(false, 'cv-tamanho');
    $ext = strtolower(pathinfo((string)$f['name'], PATHINFO_EXTENSION));
    if (!isset(CV_TIPOS[$ext])) responder(false, 'cv-tipo');
    $dados = (string)file_get_contents($f['tmp_name']);
    // Confirma o tipo pelo conteúdo: PDF começa por %PDF, DOCX é ZIP (PK), DOC é OLE (D0 CF 11 E0).
    $assinaturas = ['pdf' => '%PDF', 'docx' => "PK\x03\x04", 'doc' => "\xD0\xCF\x11\xE0"];
    if (strncmp($dados, $assinaturas[$ext], strlen($assinaturas[$ext])) !== 0) responder(false, 'cv-tipo');
    $base = preg_replace('/[^A-Za-z0-9._-]+/', '-', pathinfo((string)$f['name'], PATHINFO_FILENAME)) ?: 'cv';
    $anexo = ['nome' => mb_substr($base, 0, 60) . '.' . $ext, 'tipo' => CV_TIPOS[$ext], 'dados' => $dados];
}

$quando = (new DateTime('now', new DateTimeZone('Africa/Luanda')))->format('d/m/Y H:i');
$idioma = $pt ? 'português' : 'inglês';

if ($tipo === 'application') {
    $vaga  = $linha('position') ?: 'Candidatura espontânea';
    $link  = $linha('link', 300);
    $assunto = "Candidatura pelo site: $nome ($vaga)";
    $linhas = [
        'Nova candidatura recebida pelo site inovholding.com', '',
        "Nome: $nome", "E-mail: $email", "Vaga: $vaga",
        'Portefólio / LinkedIn: ' . ($link !== '' ? $link : 'não indicado'),
        'CV: ' . ($anexo ? 'em anexo (' . $anexo['nome'] . ')' : 'não enviado'),
        "Idioma do site: $idioma", '', 'Mensagem:', $mensagem,
    ];
} else {
    $org     = $linha('organisation');
    $assuntoForm = $linha('subject', 80) ?: 'Contacto';
    $assunto = "Contacto pelo site: $assuntoForm, $nome" . ($org !== '' ? " ($org)" : '');
    $linhas = [
        'Novo contacto recebido pelo site inovholding.com', '',
        "Nome: $nome", 'Organização: ' . ($org !== '' ? $org : 'não indicada'), "E-mail: $email",
        "Assunto: $assuntoForm", "Idioma do site: $idioma", '', 'Mensagem:', $mensagem,
    ];
}
$linhas[] = '';
$linhas[] = "Recebido a $quando (hora de Luanda). Consentimento para tratamento de dados: sim.";
$linhas[] = 'Para responder, use «Responder»: a resposta segue para o e-mail de quem escreveu.';
$corpo = implode("\r\n", $linhas);

$cfgFich = dirname(__DIR__) . '/graph-config.php';
if (!is_readable($cfgFich)) {
    error_log('enviar.php: graph-config.php em falta; o site usa a alternativa por e-mail do visitante.');
    responder(false, 'sem-config');
}
$ok = enviar_graph(require $cfgFich, $assunto, $corpo, $email, $nome, $anexo);
responder($ok, $ok ? '' : 'falha-envio');
