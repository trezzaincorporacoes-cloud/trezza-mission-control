# TREZZA Mission Control

Plugin para Obsidian no iOS 1.11.4 ou posterior. No BRAT, instale ou atualize para 0.2.2 e habilite o plugin.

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
