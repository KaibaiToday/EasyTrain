package icu.imoyuuz.easytrain;

import android.os.Bundle;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

/**
 * 原生壳的两件事：返回键映射到 WebView 历史栈 + 启动时自检更新。
 *
 * 站内导航走 History API 的 pushState（web/src/router.svelte.ts），
 * 这类"同文档导航"同样会进 WebView 的会话历史，所以 canGoBack()/goBack()
 * 能正确回退到上一页，goBack 触发的 popstate 由前端路由接住重渲染。
 * 壳里不需要知道任何路由规则，也不依赖页面暴露 JS 钩子（旧版的
 * window.__emBack 在新前端里已不存在，会导致一按返回就直接退出应用）。
 */
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // 后台线程，不阻塞首屏；有新版再去比 md5、下包、装包
        AppUpdater.checkOnLaunch(this);
    }

    @Override
    public void onBackPressed() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        // 已经在栈底：交回系统（退出应用）
        super.onBackPressed();
    }
}
