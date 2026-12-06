# Formulários do site: envio pelo Microsoft 365

O `enviar.php` envia o formulário de Contacto e o de Candidatura (com o CV em anexo) pela
Microsoft Graph, a partir da caixa `geral@inovholding.com`. O e-mail de inovholding.com está no
Microsoft 365, por isso um envio directo a partir da Hostinger falharia o SPF do domínio.

Até existir o ficheiro de configuração abaixo, o site não consegue enviar sozinho: abre uma
mensagem já preenchida no programa de e-mail do visitante, para que o contacto não se perca.

Para isto é preciso uma conta de administrador do Microsoft 365 da INOV Holding.

## 1. Registar a aplicação (Entra)

1. Abrir https://entra.microsoft.com → **Aplicações** → **Registos de aplicações** → **Novo registo**.
   - Nome: `INOV Site, formulário`
   - Tipos de conta: **Apenas contas neste directório organizacional**
   - URI de redireccionamento: deixar vazio → **Registar**
2. Na página **Descrição geral**, copiar:
   - **ID da aplicação (cliente)**
   - **ID do diretório (inquilino)**
3. **Certificados e segredos** → **Novo segredo do cliente** → validade de 24 meses → copiar o **Valor**
   (não o "ID do segredo"). Só aparece uma vez.
   Pôr um lembrete no calendário um mês antes de expirar: quando o segredo expira, o formulário deixa de enviar.

## 2. Dar permissão para enviar só como geral@

**Opção recomendada: limitada à caixa geral@** (Exchange Online PowerShell)

```powershell
Connect-ExchangeOnline
# ObjectId = "ID do objeto" em Entra → Aplicações empresariais → INOV Site, formulário
New-ServicePrincipal -AppId <ID-DA-APLICACAO> -ObjectId <ID-DO-OBJETO-DA-APP-EMPRESARIAL> -DisplayName "INOV Site"
New-ManagementScope -Name "Site-so-geral" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'geral@inovholding.com'"
New-ManagementRoleAssignment -App <ID-DA-APLICACAO> -Role "Application Mail.Send" -CustomResourceScope "Site-so-geral"
```

Nesta opção **não** se acrescenta a permissão Mail.Send no Entra. Se ela for acrescentada, deixa de
haver limite e a aplicação pode enviar como qualquer caixa.

**Opção rápida: sem limite de caixa**

Em **Permissões de API** → **Adicionar uma permissão** → **Microsoft Graph** →
**Permissões de aplicação** → `Mail.Send` → **Conceder consentimento de administrador**.
Funciona logo, mas quem obtiver o segredo pode enviar e-mails como qualquer pessoa da empresa.

## 3. Criar o ficheiro de configuração na Hostinger

hPanel → **Gestor de Ficheiros** → pasta `domains/inovholding.com/`. Esta pasta fica **acima** do
`public_html` e não é acessível pela web. Criar `graph-config.php`:

```php
<?php return [
    'tenant'        => 'ID-DO-DIRECTORIO',
    'client_id'     => 'ID-DA-APLICACAO',
    'client_secret' => 'VALOR-DO-SEGREDO',
    'mailbox'       => 'geral@inovholding.com',
];
```

## 4. Testar

Fazer um envio real pelo formulário de Contacto e outro pela Candidatura (com um CV pequeno em PDF) em https://inovholding.com/#contact e confirmar que a mensagem
chega à **Caixa de Entrada** de geral@ (não ao Lixo). O botão "Responder" deve responder para o
e-mail do visitante.

Se falhar, o motivo fica no registo de erros do PHP da Hostinger (hPanel → Avançado → Registos de erros).
As mensagens começam por `Graph token:` (ID, segredo ou inquilino errados) ou por `Graph sendMail:`
(falta de permissão ou caixa errada).
