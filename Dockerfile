FROM --platform=$BUILDPLATFORM node:lts AS dependencies

WORKDIR /app
COPY ./package.json ./package-lock.json ./

# The backup tool does not use keytar. Without optional dependencies,
# node_modules contains JavaScript that can be shared across architectures.
RUN npm ci --omit=optional

FROM node:lts

WORKDIR /app

COPY --from=dependencies /app/node_modules /app/node_modules
COPY ./bin/ /app/bin/
COPY ./lib/ /app/lib/
COPY ./package.json /app/
COPY ./package-lock.json /app/

CMD ["npm", "start"]
