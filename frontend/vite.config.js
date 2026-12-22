import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';

/**
 * Copies static fallback JSON datasets for the analyst workspace into dist/analyst/data/
 * so dual-mode fallback fetch('data/*.json') works in production builds as well as vite dev.
 */
function copyAnalystDataPlugin() {
  return {
    name: 'copy-analyst-data',
    closeBundle() {
      const srcDir = resolve(process.cwd(), 'src/analyst/data');
      const outDir = resolve(process.cwd(), 'dist/analyst/data');
      if (!existsSync(srcDir)) return;
      mkdirSync(outDir, { recursive: true });
      for (const file of readdirSync(srcDir)) {
        if (file.endsWith('.json')) {
          copyFileSync(resolve(srcDir, file), resolve(outDir, file));
        }
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  // Load env variables for the current mode (development / production)
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [copyAnalystDataPlugin()],

    // ─── Source root: all HTML pages live directly in src/
    root: 'src',

    // ─── Build output goes to ../dist (sibling of src/, outside of it)
    build: {
      outDir: '../dist',
      emptyOutDir: true,

      // Multi-page app: each .html file is its own entry point
      rollupOptions: {
        input: {
          main:               'index.html',
          login:              'login.html',
          hostedCheckout:     'hosted-checkout.html',
          paymentResult:      'payment-result.html',
          monitor:            'monitor/dashboard.html',
          liveTransactions:   'monitor/live-transactions.html',
          alertsIncidents:    'monitor/alerts-incidents.html',
          serviceApiHealth:   'monitor/service-api-health.html',
          fraudAnalytics:     'monitor/fraud-analytics.html',
          logsExplorer:       'monitor/logs-explorer.html',
          analystOverview:      'analyst/analyst-overview.html',
          analystReviewQueue:   'analyst/review-queue.html',
          analystInvestigation: 'analyst/case-investigation.html',
          analystHistory:       'analyst/decision-history.html',
          analystProfile:       'analyst/analyst-profile.html',
          analystNotifications: 'analyst/notifications.html',
          analystCustomerReports: 'analyst/customer-reports.html',
          customerOverview:      'customer/overview.html',
          customerWallet:        'customer/wallet.html',
          customerTransactions:  'customer/transactions.html',
          customerReviewCenter:  'customer/review-center.html',
          customerSendMoney:     'customer/send-money.html',
          customerBeneficiaries: 'customer/beneficiaries.html',
          customerNotifications: 'customer/notifications.html',
          customerProfile:       'customer/profile.html',
          customerMerchantPay:   'customer/merchant-pay.html',
          customerSecurity:      'customer/security-overview.html',
          merchantDashboard:     'merchant/dashboard.html',
        },
      },

      // Asset file naming with content hashes (critical for K8s cache-busting)
      assetsDir: 'assets',

      // Minify in production, skip in dev preview
      minify: mode === 'production' ? 'oxc' : false,
    },

    // ─── Static assets served at root (logos, favicons, images)
    // relative to root ('src'), so 'assets' resolves to src/assets/
    publicDir: 'assets',

    // ─── Dev server config
    server: {
      port: 5173,
      strictPort: true,
      open: '/index.html',
      proxy: {
        // All /api/* calls → Spring Boot API Gateway (local dev)
        '/api': {
          target: env.VITE_API_BASE_URL || 'http://localhost:8080',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, '/api'),
        },
      },
    },

    // ─── Preview server (runs built dist/)
    preview: {
      port: 4173,
    },

    // ─── Make env vars available to HTML via import.meta.env
    // Only vars prefixed VITE_ are exposed to the browser
    define: {},
  };
});
