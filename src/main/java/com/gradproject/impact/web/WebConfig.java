package com.gradproject.impact.web;

import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** 결과 뷰어(Vite 개발 서버)가 다른 포트에서 API 를 부를 수 있게 한다. 로컬 개발용이므로 localhost 만 허용한다. */
@Configuration
public class WebConfig implements WebMvcConfigurer {

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
                .allowedOriginPatterns("http://localhost:*", "http://127.0.0.1:*")
                .allowedMethods("GET", "POST", "DELETE")
                .exposedHeaders("Location");
    }
}
