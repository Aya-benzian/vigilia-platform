package com.vigilia.customer.dto;

import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.Size;

import java.util.List;
import java.util.UUID;

public class CustomerDisplayNamesRequest {

    @NotEmpty
    @Size(max = 100)
    private List<UUID> userIds;

    public List<UUID> getUserIds() { return userIds; }
    public void setUserIds(List<UUID> userIds) { this.userIds = userIds; }
}
