# PlayTube Global

Aplicação estática baseada no player original. A pesquisa, as recomendações e a reprodução continuam usando a API e o player do YouTube. A chave da API YouTube foi preservada do código original.

## Firebase

O aplicativo está configurado para o projeto independente `playtube-global`, no plano Spark. O login usa Firebase Authentication com o provedor Google. O Firestore está na região `southamerica-east1` (São Paulo); as regras em `firestore.rules` foram publicadas e permitem que cada usuário autenticado leia e grave apenas seu próprio documento `users/{uid}`.

Para executar localmente, sirva os arquivos por HTTP, por exemplo `python3 -m http.server 8765`, e acesse `http://localhost:8765`. O domínio `localhost` já está autorizado no Firebase. Ao publicar em outro domínio, autorize esse domínio em Authentication > Configurações > Domínios autorizados. Não abra o arquivo diretamente por `file://`.

## Como os dados funcionam

Perfil, histórico, vídeos salvos, inscrições, avaliações e comentários do PlayTube ficam no Firestore. Essas interações são privadas do próprio aplicativo: não são publicadas no YouTube nem sincronizadas com as listas da conta YouTube. As seções públicas exibidas pela API continuam sendo leitura do YouTube.

A sessão do Firebase Auth fica apenas em memória, sem `localStorage` do aplicativo; pode ser necessário entrar novamente ao recarregar. Busca e player não dependem de login, mas gravar dados exige autenticação. O estado completo do usuário é gravado em um único documento, sujeito ao limite de tamanho do Firestore e a possíveis sobrescritas quando várias abas ou dispositivos fazem alterações simultâneas.

## Segurança e teste

O projeto preserva o processamento original de dados da API, incluindo conteúdo incorporado ao HTML; revise e proteja a renderização de conteúdo externo antes de disponibilizá-lo publicamente. A chave da API YouTube é visível no navegador, como no original: restrinja suas origens e APIs no projeto Google Cloud que administra essa chave, sem modificar outros projetos sem autorização.
