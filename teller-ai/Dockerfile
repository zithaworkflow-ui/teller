FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    WORD_MCP_PYTHON_COMMAND=/opt/office-mcp-venv/bin/python \
    EXCEL_MCP_COMMAND=/opt/office-mcp-venv/bin/excel-mcp-server \
    POWERPOINT_MCP_PYTHON_COMMAND=/opt/powerpoint-mcp-venv/bin/python

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-venv \
    && python3 -m venv /opt/office-mcp-venv \
    && /opt/office-mcp-venv/bin/pip install --no-cache-dir \
        'mcp==2.2.0' \
        'office-word-mcp-server==1.1.11' \
        'excel-mcp-server==2.3.9' \
    && python3 -m venv /opt/powerpoint-mcp-venv \
    && /opt/powerpoint-mcp-venv/bin/pip install --no-cache-dir \
        'mcp[cli]==1.26.0' \
        'office-powerpoint-mcp-server==2.0.7' \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/*

COPY --chown=node:node package.json package-lock.json ./
RUN chown node:node /app
USER node
RUN npm ci --include=dev

COPY --chown=node:node . .
RUN npm run build

EXPOSE 10000

CMD ["npm", "run", "start"]
