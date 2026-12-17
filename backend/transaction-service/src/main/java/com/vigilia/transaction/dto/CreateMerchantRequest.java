package com.vigilia.transaction.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.util.UUID;

public class CreateMerchantRequest {
    @NotNull
    private UUID ownerUserId;

    @NotBlank @Size(max = 50)
    @Pattern(regexp = "^[A-Za-z0-9_-]+$")
    private String merchantCode;

    @NotBlank @Size(max = 200)
    private String name;

    @NotBlank @Size(max = 50)
    private String category;

    @NotBlank @Pattern(regexp = "^[A-Za-z]{2}$")
    private String country = "US";

    @NotBlank @Pattern(regexp = "^[A-Za-z]{3}$")
    private String currency = "USD";

    public UUID getOwnerUserId() { return ownerUserId; }
    public void setOwnerUserId(UUID ownerUserId) { this.ownerUserId = ownerUserId; }
    public String getMerchantCode() { return merchantCode; }
    public void setMerchantCode(String merchantCode) { this.merchantCode = merchantCode; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getCategory() { return category; }
    public void setCategory(String category) { this.category = category; }
    public String getCountry() { return country; }
    public void setCountry(String country) { this.country = country; }
    public String getCurrency() { return currency; }
    public void setCurrency(String currency) { this.currency = currency; }
}
