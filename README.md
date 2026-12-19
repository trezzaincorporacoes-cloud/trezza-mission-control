# TREZZA Mission Control

Plugin para Obsidian no iOS 1.11.4 ou posterior. No BRAT, instale ou atualize para 0.2.3 e habilite o plugin.

## Conectar

1. Abra **Configurações → TREZZA Mission Control** ou use o comando **Configurar Airtable**.
2. Cole o link do registro da missão de teste e um token pessoal do Airtable. Limite o token à base necessária com os escopos `data.records:read` e `data.records:write`.
3. Toque em **Testar e salvar**. O teste faz uma leitura, valida a missão e identifica o nome da nota. Não testa escrita nem altera o cofre.
4. Toque em **Consultar missão autorizada** para executar. O comando também abre o formulário se faltar a configuração.

Para trocar o token, insira o novo e repita o teste. **Desconectar** limpa a configuração local. Revogue o token também no Airtable se não precisar mais dele.

## Privacidade

O formulário não exibe o token salvo. A configuração usa o SecretStorage do Obsidian. Outros plugins do cofre podem ter acesso a esses segredos. O escopo do token pode alcançar outras tabelas na mesma base. Use somente em cofre com backup e plugins confiáveis. Não publique credenciais em issues, notas ou mensagens.

Após configuração, o plugin consulta o registro autorizado ao abrir o cofre, ao retornar após uma hora ou por comando. O teste também reage à edição da nota autorizada. Os resultados enviados se limitam ao estado, código de teste, correspondência ou hash. A criação é exclusiva e o acréscimo de referência exige verificação de versão e cópia prévia. Não há exclusão de notas.

## Diagnóstico de conexão (0.2.2)

Depois de consultar a missão, toque em **Ver diagnóstico** nas configurações ou execute **Ver diagnóstico do Airtable**. A última falha fica apenas em memória durante a sessão e é limpa ao confirmar uma escrita ou desconectar. O painel distingue o teste de conexão, a leitura inicial, a releitura de segurança e o envio dos campos alterados.

HTTP 403 indica que a solicitação foi recusada. O método e a etapa mostram qual operação falhou. O diagnóstico exibe somente códigos e mensagens reconhecidos, sem o corpo bruto, cabeçalhos, conteúdo de notas ou identificadores. Não compartilhe a tela de configuração ou tokens. Se a escrita falhar depois da criação local, mantenha a nota e use o mesmo comando para conferir a missão novamente.

## Isolar uma recusa de escrita (0.2.3)

Execute **Testar escrita por campo** e toque em **Executar teste**. Só funciona com a missão de teste configurada e em andamento ou pendente. Não execute enquanto alguém edita a missão. Nenhum arquivo do cofre é acessado pelo teste. A rotina consulta o registro, tenta consultar o perfil da base com a autorização existente, reenvia separadamente os valores atuais de Status e Resultado e confere o registro. São até sete requisições, incluindo dois PATCH reais. Podem gerar histórico ou automações. O Airtable não oferece transação entre a releitura e a escrita.

O destino é uma impressão abreviada do caminho da API, sem exibir os identificadores. O perfil pode ficar indisponível se a leitura dos metadados não estiver autorizada ou a base não aparecer na primeira página. Isso não impede o teste e não exige novos escopos. Uma recusa isolada aponta o campo a conferir. Se ambos forem recusados, verificar a permissão do titular na base e as regras de edição dos campos. HTTP 200 para o mesmo valor não garante autorização para alterar o conteúdo. O teste não marca a missão como concluída.

## Homologação no iPhone (0.2.4)

Com a nota de teste original presente e a missão em andamento, use **Homologar no iPhone** nas configurações. O comando aceita apenas a missão de teste configurada. Se o texto corresponde ao modelo original, cria uma cópia local verificada e acrescenta um código aleatório de oito dígitos hexadecimais. Reutiliza um retorno válido já presente. Não substitui conteúdo divergente. Não inclua segredos na linha de retorno.

A confirmação preserva o histórico de Resultado e envia somente os campos alterados. O comando relê o registro. Em caso de PATCH 403 executa o teste por campo, com até oito requisições adicionais. Os escopos só aparecem se informados pela API. A leitura de metadados é opcional. Os relatórios da sessão ficam separados, são limpos ao salvar a configuração ou desconectar e não contêm o token. A leitura da nota e o retorno não comprovam a sincronização com outro aparelho. O plugin exige Obsidian aberto no iOS. Não existe execução garantida em segundo plano.

Testes locais com Node 24 usando node --test tests/*.mjs. O teste HTTP usa loopback e Markdown temporário. Os demais usam dados fictícios. Para interromper, desative o plugin. Preserve a nota, o backup e o histórico antes de reverter pelo BRAT.
