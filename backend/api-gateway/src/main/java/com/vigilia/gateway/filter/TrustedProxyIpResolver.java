package com.vigilia.gateway.filter;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.util.StringUtils;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Resolves the real client IP address for rate limiting while preventing header spoofing.
 * <p>
 * Forwarding headers ({@code X-Real-IP}, {@code X-Forwarded-For}) are trusted ONLY when
 * the direct TCP peer ({@code remoteAddress}) matches an explicitly configured entry in
 * {@code vigilia.ratelimit.trusted-proxies} (exact IP or CIDR range).
 */
public class TrustedProxyIpResolver {

    private static final Logger log = LoggerFactory.getLogger(TrustedProxyIpResolver.class);

    private static final String X_REAL_IP_HEADER = "X-Real-IP";
    private static final String X_FORWARDED_FOR_HEADER = "X-Forwarded-For";
    private static final String UNKNOWN_IP = "unknown";

    private static final Pattern IPV4_PATTERN = Pattern.compile(
            "^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$");
    private static final Pattern IPV6_CHARS_PATTERN = Pattern.compile("^[0-9a-fA-F:]+(%[0-9a-zA-Z._-]+)?$");

    private final List<CidrRule> trustedProxyRules;

    public TrustedProxyIpResolver(List<String> trustedProxies) {
        List<CidrRule> rules = new ArrayList<>();
        if (trustedProxies != null) {
            for (String raw : trustedProxies) {
                if (StringUtils.hasText(raw)) {
                    rules.add(CidrRule.parse(raw.trim()));
                }
            }
        }
        this.trustedProxyRules = List.copyOf(rules);
    }

    public int getTrustedProxyCount() {
        return trustedProxyRules.size();
    }

    /**
     * Resolves the client IP for rate-limit bucketing.
     * Direct connections from non-trusted peers ignore all forwarding headers.
     */
    public String resolveClientIp(ServerHttpRequest request) {
        if (request == null) {
            return UNKNOWN_IP;
        }

        InetSocketAddress remoteSocket = request.getRemoteAddress();
        InetAddress remoteInet = remoteSocket != null ? remoteSocket.getAddress() : null;
        String tcpIp = extractTcpIp(remoteSocket, remoteInet);

        if (remoteInet == null || !isTrustedProxy(remoteInet)) {
            return tcpIp;
        }

        String realIp = request.getHeaders().getFirst(X_REAL_IP_HEADER);
        if (StringUtils.hasText(realIp)) {
            InetAddress parsedRealIp = parseIpLiteral(realIp.trim());
            if (parsedRealIp != null && !isTrustedProxy(parsedRealIp)) {
                return parsedRealIp.getHostAddress();
            }
            if (parsedRealIp == null) {
                log.debug("Ignoring malformed X-Real-IP header from trusted proxy [remote={}]", tcpIp);
            }
        }

        String forwardedFor = request.getHeaders().getFirst(X_FORWARDED_FOR_HEADER);
        if (StringUtils.hasText(forwardedFor)) {
            String[] parts = forwardedFor.split(",");
            for (int i = parts.length - 1; i >= 0; i--) {
                String candidate = parts[i].trim();
                if (!StringUtils.hasText(candidate)) {
                    continue;
                }
                InetAddress parsed = parseIpLiteral(candidate);
                if (parsed == null) {
                    // Stop immediately on malformed hop so earlier client-supplied values are never trusted
                    log.debug("Stopping X-Forwarded-For parsing on malformed entry [remote={}]", tcpIp);
                    break;
                }
                if (!isTrustedProxy(parsed)) {
                    return parsed.getHostAddress();
                }
            }
        }

        return tcpIp;
    }

    public boolean isTrustedProxy(InetAddress address) {
        if (address == null || trustedProxyRules.isEmpty()) {
            return false;
        }
        for (CidrRule rule : trustedProxyRules) {
            if (rule.matches(address)) {
                return true;
            }
        }
        return false;
    }

    private String extractTcpIp(InetSocketAddress remoteSocket, InetAddress remoteInet) {
        if (remoteInet != null && StringUtils.hasText(remoteInet.getHostAddress())) {
            return remoteInet.getHostAddress();
        }
        if (remoteSocket != null && StringUtils.hasText(remoteSocket.getHostString())) {
            return remoteSocket.getHostString();
        }
        return UNKNOWN_IP;
    }

    /**
     * Parses a strict IPv4/IPv6 literal without performing DNS lookups.
     */
    static InetAddress parseIpLiteral(String candidate) {
        if (!StringUtils.hasText(candidate)) {
            return null;
        }
        String value = candidate.trim();
        if (value.startsWith("[") && value.endsWith("]") && value.length() > 2) {
            value = value.substring(1, value.length() - 1);
        }
        boolean isIpv4 = IPV4_PATTERN.matcher(value).matches();
        boolean isIpv6 = !isIpv4 && value.contains(":") && IPV6_CHARS_PATTERN.matcher(value).matches();
        if (!isIpv4 && !isIpv6) {
            return null;
        }
        try {
            return InetAddress.getByName(value);
        } catch (UnknownHostException e) {
            return null;
        }
    }

    private static final class CidrRule {
        private final byte[] networkBytes;
        private final int prefixLength;

        private CidrRule(byte[] networkBytes, int prefixLength) {
            this.networkBytes = networkBytes;
            this.prefixLength = prefixLength;
        }

        private static CidrRule parse(String spec) {
            int slashIdx = spec.indexOf('/');
            String ipPart = slashIdx >= 0 ? spec.substring(0, slashIdx).trim() : spec;
            InetAddress addr = parseIpLiteral(ipPart);
            if (addr == null) {
                throw new IllegalArgumentException("Invalid trusted proxy IP/CIDR entry: " + spec);
            }
            byte[] bytes = addr.getAddress();
            int maxBits = bytes.length * 8;
            int prefix = maxBits;
            if (slashIdx >= 0) {
                try {
                    prefix = Integer.parseInt(spec.substring(slashIdx + 1).trim());
                } catch (NumberFormatException e) {
                    throw new IllegalArgumentException("Invalid CIDR prefix in trusted proxy entry: " + spec, e);
                }
                if (prefix < 0 || prefix > maxBits) {
                    throw new IllegalArgumentException("CIDR prefix out of range in trusted proxy entry: " + spec);
                }
            }
            return new CidrRule(bytes, prefix);
        }

        private boolean matches(InetAddress candidate) {
            byte[] candidateBytes = candidate.getAddress();
            if (candidateBytes.length != networkBytes.length) {
                return false;
            }
            int fullBytes = prefixLength / 8;
            for (int i = 0; i < fullBytes; i++) {
                if (candidateBytes[i] != networkBytes[i]) {
                    return false;
                }
            }
            int remainingBits = prefixLength % 8;
            if (remainingBits > 0) {
                int mask = (0xFF << (8 - remainingBits)) & 0xFF;
                return (candidateBytes[fullBytes] & mask) == (networkBytes[fullBytes] & mask);
            }
            return true;
        }
    }
}
