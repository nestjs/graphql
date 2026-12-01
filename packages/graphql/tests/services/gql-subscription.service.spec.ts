import { EventEmitter, once } from 'events';
import { createServer, Server } from 'http';
import { AddressInfo, connect, Socket } from 'net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';
import {
  GqlSubscriptionService,
  GqlSubscriptionServiceOptions,
} from '../../lib/services/gql-subscription.service.js';

const createMockSocket = () => {
  const socket = new EventEmitter() as any;
  socket.write = vi.fn();
  socket.end = vi.fn();
  socket.destroy = vi.fn();
  socket.setTimeout = vi.fn();
  socket.setNoDelay = vi.fn();
  socket.setKeepAlive = vi.fn();
  socket.readable = true;
  socket.writable = true;
  socket.bytesWritten = 0;
  socket.remoteAddress = '127.0.0.1';
  return socket;
};

const { mockUseServer } = vi.hoisted(() => ({
  mockUseServer: vi.fn().mockReturnValue({ dispose: vi.fn() }),
}));

// Only mock useServer from graphql-ws; use the real WebSocketServer from 'ws'
vi.mock('graphql-ws/use/ws', () => ({
  useServer: mockUseServer,
}));

vi.mock('graphql-ws', () => ({
  GRAPHQL_TRANSPORT_WS_PROTOCOL: 'graphql-transport-ws',
}));

describe('GqlSubscriptionService', () => {
  let mockHttpServer: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockHttpServer = {
      on: vi.fn(),
      listenerCount: vi.fn().mockReturnValue(1),
    };
  });

  describe('constructor', () => {
    it('should create default WebSocketServer instance when no custom server is provided', () => {
      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': {},
      };

      const service = new GqlSubscriptionService(options, mockHttpServer);
      const wss: WebSocketServer = (service as any).wss;

      expect(wss).toBeInstanceOf(WebSocketServer);
      expect(wss.options.path).toBe('/graphql');
      expect(wss.options.noServer).toBe(true);
    });

    it('should use custom WebSocketServer instance when provided', () => {
      const customWss = new WebSocketServer({
        noServer: true,
        path: '/subscriptions',
      });

      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': {
          server: customWss,
        },
      };

      const service = new GqlSubscriptionService(options, mockHttpServer);

      expect((service as any).wss).toBe(customWss);
      expect((service as any).wss.options.path).toBe('/subscriptions');
    });

    it('should throw an error if custom server is not instantiated with noServer: true', () => {
      const invalidWss = {
        options: {
          noServer: false,
          path: '/custom',
        },
      } as any;

      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': {
          server: invalidWss,
        },
      };

      expect(() => new GqlSubscriptionService(options, mockHttpServer)).toThrow(
        'Custom WebSocketServer passed to "graphql-ws" must be instantiated with "noServer: true".',
      );
    });

    it('should handle boolean true for graphql-ws (default behavior)', () => {
      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': true,
      };

      const service = new GqlSubscriptionService(options, mockHttpServer);
      const wss: WebSocketServer = (service as any).wss;

      expect(wss).toBeInstanceOf(WebSocketServer);
      expect(wss.options.path).toBe('/graphql');
      expect(wss.options.noServer).toBe(true);
    });
  });

  describe('initialize & upgrade handling', () => {
    it('should not pass server, path or unclaimedUpgradeTimeout to useServer options', () => {
      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': {
          path: '/ws',
          connectionInitWaitTimeout: 5000,
          unclaimedUpgradeTimeout: 5000,
        },
      };

      new GqlSubscriptionService(options, mockHttpServer);

      const callArgs = mockUseServer.mock.calls[0][0];
      expect(callArgs).not.toHaveProperty('path');
      expect(callArgs).not.toHaveProperty('server');
      expect(callArgs).not.toHaveProperty('unclaimedUpgradeTimeout');
      expect(callArgs).toHaveProperty('connectionInitWaitTimeout', 5000);
    });

    it('should prioritize custom server path over driver default path', () => {
      const customWss = new WebSocketServer({
        noServer: true,
        path: '/subscriptions',
      });

      const handleUpgradeSpy = vi.spyOn(customWss, 'handleUpgrade');

      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql', // Driver default
        'graphql-ws': {
          server: customWss, // Custom server with path: '/subscriptions'
        },
      };

      new GqlSubscriptionService(options, mockHttpServer);
      const upgradeHandler = mockHttpServer.on.mock.calls.find(
        (call: any[]) => call[0] === 'upgrade',
      )[1];

      // 1. Request to custom server path '/subscriptions' should be handled
      const mockReqValid = {
        url: '/subscriptions',
        headers: {
          'sec-websocket-protocol': 'graphql-transport-ws',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'sec-websocket-version': '13',
          upgrade: 'websocket',
          connection: 'Upgrade',
        },
        method: 'GET',
      };
      const mockSocket = createMockSocket();
      const mockHead = Buffer.alloc(0);

      upgradeHandler(mockReqValid, mockSocket, mockHead);
      expect(handleUpgradeSpy).toHaveBeenCalledWith(
        mockReqValid,
        mockSocket,
        mockHead,
        expect.any(Function),
      );

      handleUpgradeSpy.mockClear();

      // 2. Request to driver path '/graphql' should NOT be handled because custom server's path is '/subscriptions'
      const mockReqInvalid = {
        url: '/graphql',
        headers: {
          'sec-websocket-protocol': 'graphql-transport-ws',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'sec-websocket-version': '13',
          upgrade: 'websocket',
          connection: 'Upgrade',
        },
        method: 'GET',
      };

      upgradeHandler(mockReqInvalid, createMockSocket(), mockHead);
      expect(handleUpgradeSpy).not.toHaveBeenCalled();
    });

    it('should use explicit graphql-ws path when custom server has no internal path', () => {
      const customWss = new WebSocketServer({
        noServer: true,
      });

      const handleUpgradeSpy = vi.spyOn(customWss, 'handleUpgrade');

      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': {
          server: customWss,
          path: '/explicit-path',
        },
      };

      new GqlSubscriptionService(options, mockHttpServer);
      const upgradeHandler = mockHttpServer.on.mock.calls.find(
        (call: any[]) => call[0] === 'upgrade',
      )[1];

      const mockReq = {
        url: '/explicit-path',
        headers: {
          'sec-websocket-protocol': 'graphql-transport-ws',
          'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
          'sec-websocket-version': '13',
          upgrade: 'websocket',
          connection: 'Upgrade',
        },
        method: 'GET',
      };
      const mockSocket = createMockSocket();
      const mockHead = Buffer.alloc(0);

      upgradeHandler(mockReq, mockSocket, mockHead);
      expect(handleUpgradeSpy).toHaveBeenCalledWith(
        mockReq,
        mockSocket,
        mockHead,
        expect.any(Function),
      );
    });

    it('should fail closed and not handle upgrade if no path resolves', () => {
      const customWss = new WebSocketServer({
        noServer: true,
        // No path configured on custom wss
      });

      const handleUpgradeSpy = vi.spyOn(customWss, 'handleUpgrade');

      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: undefined, // No path on driver
        'graphql-ws': {
          server: customWss,
        },
      };

      new GqlSubscriptionService(options, mockHttpServer);
      const upgradeHandler = mockHttpServer.on.mock.calls.find(
        (call: any[]) => call[0] === 'upgrade',
      )[1];

      const mockReq = {
        url: '/any-random-url',
        headers: { 'sec-websocket-protocol': 'graphql-transport-ws' },
      };

      const mockSocket = createMockSocket();
      upgradeHandler(mockReq, mockSocket, Buffer.alloc(0));
      // Should fail closed: not handle random requests
      expect(handleUpgradeSpy).not.toHaveBeenCalled();
      expect(mockSocket.destroy).toHaveBeenCalled();
    });

    it('should destroy upgrades to other paths when no other upgrade listener exists', () => {
      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': true,
      };

      const service = new GqlSubscriptionService(options, mockHttpServer);
      const handleUpgradeSpy = vi.spyOn((service as any).wss, 'handleUpgrade');
      const upgradeHandler = mockHttpServer.on.mock.calls.find(
        (call: any[]) => call[0] === 'upgrade',
      )[1];

      for (const url of [
        '/another',
        '/',
        '/graphq',
        'http://127.0.0.1/graphql',
      ]) {
        const mockSocket = createMockSocket();
        upgradeHandler({ url, headers: {} }, mockSocket, Buffer.alloc(0));
        expect(mockSocket.listenerCount('error')).toBe(1);
        expect(mockSocket.destroy).toHaveBeenCalled();
      }
      expect(handleUpgradeSpy).not.toHaveBeenCalled();
    });

    describe('when another upgrade listener is present', () => {
      // "bytesWritten" is what the connection has already been sent, for
      // example the responses to earlier requests on a keep-alive connection
      const upgradeToAnotherPath = (
        bytesWritten: number,
        graphqlWsConfig: GqlSubscriptionServiceOptions['graphql-ws'] = true,
      ) => {
        mockHttpServer.listenerCount.mockReturnValue(2);
        const service = new GqlSubscriptionService(
          {
            schema: {} as any,
            path: '/graphql',
            'graphql-ws': graphqlWsConfig,
          },
          mockHttpServer,
        );
        const handleUpgradeSpy = vi.spyOn(
          (service as any).wss,
          'handleUpgrade',
        );
        const upgradeHandler = mockHttpServer.on.mock.calls.find(
          (call: any[]) => call[0] === 'upgrade',
        )[1];

        const mockSocket = createMockSocket();
        mockSocket.bytesWritten = bytesWritten;
        upgradeHandler(
          { url: '/another', headers: {} },
          mockSocket,
          Buffer.alloc(0),
        );
        return { mockSocket, handleUpgradeSpy };
      };

      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      it('should leave upgrades to other paths to other upgrade listeners, without crashing on a reset', () => {
        const { mockSocket, handleUpgradeSpy } = upgradeToAnotherPath(0);

        expect(handleUpgradeSpy).not.toHaveBeenCalled();
        expect(mockSocket.destroy).not.toHaveBeenCalled();
        // A connection reset must not surface as an unhandled "error" event
        expect(() =>
          mockSocket.emit('error', new Error('read ECONNRESET')),
        ).not.toThrow();
        expect(mockSocket.destroy).toHaveBeenCalled();
      });

      it('should close an upgrade to another path that no listener claims after a delay', () => {
        const { mockSocket } = upgradeToAnotherPath(0);

        vi.advanceTimersByTime(999);
        expect(mockSocket.destroy).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(mockSocket.destroy).toHaveBeenCalledOnce();
      });

      it.each(['data', 'readable'])(
        'should keep an upgrade to another path that another listener reads from ("%s")',
        (event) => {
          const { mockSocket } = upgradeToAnotherPath(0);
          mockSocket.on(event, () => {});

          vi.advanceTimersByTime(1000);
          expect(mockSocket.destroy).not.toHaveBeenCalled();
        },
      );

      it('should close an unclaimed upgrade that arrives with bytes already written', () => {
        // a keep-alive connection that answered a plain request first
        const { mockSocket } = upgradeToAnotherPath(124);

        vi.advanceTimersByTime(1000);
        expect(mockSocket.destroy).toHaveBeenCalledOnce();
      });

      it('should close an unclaimed upgrade that is written to afterwards', () => {
        const { mockSocket } = upgradeToAnotherPath(0);
        // the response to a request pipelined before the upgrade request
        mockSocket.bytesWritten += 124;

        vi.advanceTimersByTime(1000);
        expect(mockSocket.destroy).toHaveBeenCalledOnce();
      });

      it('should close an unclaimed upgrade that the HTTP server resumed', () => {
        const { mockSocket } = upgradeToAnotherPath(0);
        // backpressure from pipelined requests ending after the upgrade
        mockSocket.readableFlowing = true;

        vi.advanceTimersByTime(1000);
        expect(mockSocket.destroy).toHaveBeenCalledOnce();
      });

      it('should wait for "unclaimedUpgradeTimeout" before closing an unclaimed upgrade', () => {
        const { mockSocket } = upgradeToAnotherPath(0, {
          unclaimedUpgradeTimeout: 5000,
        });

        vi.advanceTimersByTime(4999);
        expect(mockSocket.destroy).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(mockSocket.destroy).toHaveBeenCalledOnce();
      });

      it('should leave an unclaimed upgrade open when "unclaimedUpgradeTimeout" is 0', () => {
        const { mockSocket } = upgradeToAnotherPath(0, {
          unclaimedUpgradeTimeout: 0,
        });

        vi.runAllTimers();
        expect(mockSocket.destroy).not.toHaveBeenCalled();
      });
    });

    describe('on an HTTP server shared by two services', () => {
      const unclaimedUpgradeTimeout = 100;
      let httpServer: Server;
      let port: number;
      let serverSocket: Promise<Socket>;
      let client: Socket | WebSocket | undefined;

      const closedWithin = async (ms: number) => {
        const socket = await serverSocket;
        return Promise.race([
          once(socket, 'close').then(() => true),
          new Promise<boolean>((resolve) =>
            setTimeout(() => resolve(false), ms),
          ),
        ]);
      };

      beforeEach(async () => {
        // Answers once the requests pipelined behind this one have been parsed
        httpServer = createServer((_req, res) => {
          setImmediate(() => res.end('ok'));
        });
        for (const path of ['/graphql', '/admin/graphql']) {
          new GqlSubscriptionService(
            {
              schema: {} as any,
              path,
              'graphql-ws': { unclaimedUpgradeTimeout },
            },
            httpServer,
          );
        }
        serverSocket = once(httpServer, 'connection').then(
          ([socket]) => socket,
        );
        await new Promise<void>((resolve) =>
          httpServer.listen(0, '127.0.0.1', resolve),
        );
        port = (httpServer.address() as AddressInfo).port;
      });

      afterEach(async () => {
        if (client instanceof WebSocket) {
          client.terminate();
        } else {
          client?.destroy();
        }
        client = undefined;
        (await serverSocket).destroy();
        await new Promise((resolve) => httpServer.close(resolve));
      });

      it('should close an unclaimed upgrade pipelined behind a request that is still being answered', async () => {
        client = connect(port, '127.0.0.1');
        client.write(
          'GET / HTTP/1.1\r\nHost: localhost\r\n\r\n' +
            'GET /another HTTP/1.1\r\nHost: localhost\r\n' +
            'Connection: Upgrade\r\nUpgrade: websocket\r\n\r\n',
        );
        const [answer] = await once(client, 'data');
        expect(answer.toString()).toMatch(/^HTTP\/1\.1 200 OK/);

        expect(await closedWithin(unclaimedUpgradeTimeout * 10)).toBe(true);
      });

      it('should keep an upgrade that the service registered first has claimed', async () => {
        client = new WebSocket(`ws://127.0.0.1:${port}/graphql`);
        await once(client, 'open');

        // Nothing is written after the handshake until the client speaks
        expect(await closedWithin(unclaimedUpgradeTimeout * 3)).toBe(false);
        expect(client.readyState).toBe(WebSocket.OPEN);
      });
    });

    it('should only handle upgrades to the whole path when custom server has no internal path', () => {
      const customWss = new WebSocketServer({ noServer: true });
      const handleUpgradeSpy = vi
        .spyOn(customWss, 'handleUpgrade')
        .mockImplementation(() => {});

      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': { server: customWss },
      };

      new GqlSubscriptionService(options, mockHttpServer);
      const upgradeHandler = mockHttpServer.on.mock.calls.find(
        (call: any[]) => call[0] === 'upgrade',
      )[1];

      for (const url of [
        '/graphql-admin',
        '/graphql/admin',
        '/graphql/../live',
      ]) {
        upgradeHandler(
          { url, headers: {} },
          createMockSocket(),
          Buffer.alloc(0),
        );
      }
      // Another listener on the HTTP server may own these; claiming them too
      // makes "handleUpgrade()" throw for the same socket
      expect(handleUpgradeSpy).not.toHaveBeenCalled();

      upgradeHandler(
        { url: '/graphql?token=1', headers: {} },
        createMockSocket(),
        Buffer.alloc(0),
      );
      expect(handleUpgradeSpy).toHaveBeenCalledTimes(1);
    });

    it('should not take over upgrades when graphql-ws is not enabled', () => {
      const configs: GqlSubscriptionServiceOptions[] = [
        { schema: {} as any, path: '/graphql' },
        { schema: {} as any, path: '/graphql', 'graphql-ws': false },
      ];

      for (const options of configs) {
        new GqlSubscriptionService(options, mockHttpServer);
      }

      expect(mockUseServer).not.toHaveBeenCalled();
      expect(mockHttpServer.on).not.toHaveBeenCalledWith(
        'upgrade',
        expect.any(Function),
      );
    });

    it('should hand upgrades with another subprotocol to the server to reject', () => {
      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': true,
      };

      const service = new GqlSubscriptionService(options, mockHttpServer);
      const handleUpgradeSpy = vi.spyOn((service as any).wss, 'handleUpgrade');

      const upgradeHandler = mockHttpServer.on.mock.calls.find(
        (call: any[]) => call[0] === 'upgrade',
      )[1];

      const mockReq = {
        url: '/graphql',
        headers: { 'sec-websocket-protocol': 'other-protocol' },
      };

      upgradeHandler(mockReq, createMockSocket(), Buffer.alloc(0));
      expect(handleUpgradeSpy).toHaveBeenCalled();
    });
  });

  describe('stop', () => {
    it('should dispose graphql-ws', async () => {
      const options: GqlSubscriptionServiceOptions = {
        schema: {} as any,
        path: '/graphql',
        'graphql-ws': true,
      };

      const service = new GqlSubscriptionService(options, mockHttpServer);

      await service.stop();

      expect((service as any).wsGqlDisposable.dispose).toHaveBeenCalled();
    });
  });
});
