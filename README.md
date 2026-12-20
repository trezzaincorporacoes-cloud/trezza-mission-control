# TREZZA Mission Control 0.4.0

## Fila de missões

Na versão 0.4.0, abra o mesmo cofre no iPhone e no computador com Obsidian Sync já configurado. Em cada dispositivo, abra os ajustes do plugin e toque em **Autorizar fila de missões**, começando pelo iPhone. Confirme o identificador no painel. Esse acesso é separado da homologação anterior e expira em 30 dias.

A fila confere a nota de teste existente em modo somente leitura. Envia o resumo SHA-256 da nota e a revisão do pedido. A comparação exige duas autorizações distintas e clientes iOS e desktop. A coincidência confirma igualdade do conteúdo observado, sem comprovar qual serviço o transportou. A API não recebe o texto da nota. Uma missão de referência cria apenas um link para o registro de origem, sem copiar o conteúdo empresarial. Não há sobrescrita, exclusão ou publicação de notas.

O plugin consulta uma missão ao vincular ou reabrir o cofre, ou pelo comando **Consultar próxima missão**. Se o Sync ainda estiver baixando arquivos, a missão fica pendente. Não use o comando antigo de teste para vincular a fila. A reversão para a versão 0.3.1 desativa a fila.

## Homologação anterior

No iPhone, atualize pelo BRAT e reabra o Obsidian. Em Ajustes → TREZZA Mission Control, toque em **Abrir painel e autorizar**. Use a conta do painel apenas no site trezza-os.vercel.app. Confira se as oito posições do identificador são iguais às do plugin. Autorize somente uma solicitação que você iniciou. Toque em **Voltar ao Obsidian** se o navegador não voltar automaticamente.

A autorização vale por 30 dias para a missão de teste. O vínculo usa um segredo aleatório local no SecretStorage e uma assinatura do servidor. Outros plugins do cofre podem acessar esse armazenamento. Desvincular apaga o vínculo local. Não compartilhe links de autorização. Esta versão não exige que o usuário cole senhas ou tokens no plugin. A configuração antiga é preservada e não é usada pelo fluxo central.

O plugin exige a nota de homologação original. Um código de retorno existente é reutilizado. Se a nota ainda contém apenas o modelo original, uma cópia verificada é feita antes de acrescentar o código. O servidor recebe apenas o código, a revisão e a operação. A nota não é enviada. O aplicativo precisa estar aberto para processar a missão. Em caso de falha, a reabertura consulta o estado atual. Não há exclusão automática.

A integração central está limitada à homologação. A rotina direta anterior está desativada. As funções anteriores são mantidas para regressão e o rollback está disponível na tag 0.2.4. Para interromper, desative o plugin. Evite reativar uma versão anterior sem revisar as permissões antigas.

Testes com Node 24 em tests/central.mjs. As suítes plugin.mjs e http.mjs exercitam o fluxo legado de forma isolada.

A versão 0.3.1 recupera o identificador pendente ao abrir os ajustes. O link é preparado antes do toque. Se o sistema não abrir o navegador, há uma alternativa em **O painel não abriu?**. O link contém somente o desafio público e deve ser utilizado no mesmo aparelho. **Conferir retorno** fica disponível após o vínculo.
