                               

pragma solidity ^0.8.0;

   
                                                           
                                               
  
                                                                             
                                       
  
                                       
   
interface IERC165 {
       
                                                                             
                                           
                                                                                        
                                                     
      
                                                        
       
    function supportsInterface(bytes4 interfaceId) external view returns (bool);
}

   
                                                           
   
interface IERC721 is IERC165 {
       
                                                                            
       
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);

       
                                                                                  
       
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);

       
                                                                                                         
       
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);

       
                                                                
       
    function balanceOf(address owner) external view returns (uint256 balance);

       
                                                     
      
                    
      
                              
       
    function ownerOf(uint256 tokenId) external view returns (address owner);

       
                                                                                                         
                                                                                    
      
                    
      
                                           
                                         
                                                           
                                                                                                                                 
                                                                                                                                        
      
                                
       
    function safeTransferFrom(
        address from,
        address to,
        uint256 tokenId
    ) external;

       
                                                          
      
                                                                                              
      
                    
      
                                           
                                         
                                                 
                                                                                                                        
      
                                
       
    function transferFrom(
        address from,
        address to,
        uint256 tokenId
    ) external;

       
                                                                                    
                                                             
      
                                                                                                                
      
                    
      
                                                                  
                              
      
                                 
       
    function approve(address to, uint256 tokenId) external;

       
                                                             
      
                    
      
                              
       
    function getApproved(uint256 tokenId) external view returns (address operator);

       
                                                                       
                                                                                                 
      
                    
      
                                             
      
                                       
       
    function setApprovalForAll(address operator, bool _approved) external;

       
                                                                                        
      
                              
       
    function isApprovedForAll(address owner, address operator) external view returns (bool);

       
                                                                 
      
                    
      
                                           
                                         
                                                           
                                                                                                                        
                                                                                                                                        
      
                                
       
    function safeTransferFrom(
        address from,
        address to,
        uint256 tokenId,
        bytes calldata data
    ) external;
}

   
                                                  
  
                                                                                                                      
                                                                       
  
              
                                                                                               
                                                                                                   
    
      
  
                                                                                              
   
abstract contract ERC165 is IERC165 {
       
                                            
       
    function supportsInterface(bytes4 interfaceId) public view virtual override returns (bool) {
        return interfaceId == type(IERC165).interfaceId;
    }
}

   
                          
   
library Strings {
    bytes16 private constant _HEX_SYMBOLS = "0123456789abcdef";

       
                                                                              
       
    function toString(uint256 value) internal pure returns (string memory) {
                                                                 
                                                                                                                        

        if (value == 0) {
            return "0";
        }
        uint256 temp = value;
        uint256 digits;
        while (temp != 0) {
            digits++;
            temp /= 10;
        }
        bytes memory buffer = new bytes(digits);
        while (value != 0) {
            digits -= 1;
            buffer[digits] = bytes1(uint8(48 + uint256(value % 10)));
            value /= 10;
        }
        return string(buffer);
    }

       
                                                                                  
       
    function toHexString(uint256 value) internal pure returns (string memory) {
        if (value == 0) {
            return "0x00";
        }
        uint256 temp = value;
        uint256 length = 0;
        while (temp != 0) {
            length++;
            temp >>= 8;
        }
        return toHexString(value, length);
    }

       
                                                                                                    
       
    function toHexString(uint256 value, uint256 length) internal pure returns (string memory) {
        bytes memory buffer = new bytes(2 * length + 2);
        buffer[0] = "0";
        buffer[1] = "x";
        for (uint256 i = 2 * length + 1; i > 1; --i) {
            buffer[i] = _HEX_SYMBOLS[value & 0xf];
            value >>= 4;
        }
        require(value == 0, "Strings: hex length insufficient");
        return string(buffer);
    }
}

   
                                                                               
                                                                              
                                                                            
                                                                            
                                                                              
                 
  
                                                                           
   
abstract contract Context {
    function _msgSender() internal view virtual returns (address) {
        return msg.sender;
    }

    function _msgData() internal view virtual returns (bytes calldata) {
        return msg.data;
    }
}

   
                                                           
   
library Address {
       
                                                    
      
                      
           
                                                                             
                                                                     
      
                                                                     
                          
      
                                     
                                    
                                                     
                                                              
           
       
    function isContract(address account) internal view returns (bool) {
                                                                              
                                                                        
                                 

        uint256 size;
        assembly {
            size := extcodesize(account)
        }
        return size > 0;
    }

       
                                                                        
                                                                         
      
                                                                              
                                                                               
                                                                     
                                                       
      
                                                                                                    
      
                                                                                 
                                                                     
                               
                                                                                                                                                                
       
    function sendValue(address payable recipient, uint256 amount) internal {
        require(address(this).balance >= amount, "Address: insufficient balance");

        (bool success, ) = recipient.call{value: amount}("");
        require(success, "Address: unable to send value, recipient may have reverted");
    }

       
                                                                         
                                                                          
                        
      
                                                                         
                                                       
      
                                                                              
                                                                                                                                                            
      
                    
      
                                     
                                                      
      
                              
       
    function functionCall(address target, bytes memory data) internal returns (bytes memory) {
        return functionCall(target, data, "Address: low-level call failed");
    }

       
                                                                                        
                                                                        
      
                              
       
    function functionCall(
        address target,
        bytes memory data,
        string memory errorMessage
    ) internal returns (bytes memory) {
        return functionCallWithValue(target, data, 0, errorMessage);
    }

       
                                                                               
                                                     
      
                    
      
                                                                           
                                                        
      
                              
       
    function functionCallWithValue(
        address target,
        bytes memory data,
        uint256 value
    ) internal returns (bytes memory) {
        return functionCallWithValue(target, data, value, "Address: low-level call with value failed");
    }

       
                                                                                                             
                                                                             
      
                              
       
    function functionCallWithValue(
        address target,
        bytes memory data,
        uint256 value,
        string memory errorMessage
    ) internal returns (bytes memory) {
        require(address(this).balance >= value, "Address: insufficient balance for call");
        require(isContract(target), "Address: call to non-contract");

        (bool success, bytes memory returndata) = target.call{value: value}(data);
        return verifyCallResult(success, returndata, errorMessage);
    }

       
                                                                               
                                    
      
                              
       
    function functionStaticCall(address target, bytes memory data) internal view returns (bytes memory) {
        return functionStaticCall(target, data, "Address: low-level static call failed");
    }

       
                                                                                      
                                    
      
                              
       
    function functionStaticCall(
        address target,
        bytes memory data,
        string memory errorMessage
    ) internal view returns (bytes memory) {
        require(isContract(target), "Address: static call to non-contract");

        (bool success, bytes memory returndata) = target.staticcall(data);
        return verifyCallResult(success, returndata, errorMessage);
    }

       
                                                                               
                                      
      
                              
       
    function functionDelegateCall(address target, bytes memory data) internal returns (bytes memory) {
        return functionDelegateCall(target, data, "Address: low-level delegate call failed");
    }

       
                                                                                      
                                      
      
                              
       
    function functionDelegateCall(
        address target,
        bytes memory data,
        string memory errorMessage
    ) internal returns (bytes memory) {
        require(isContract(target), "Address: delegate call to non-contract");

        (bool success, bytes memory returndata) = target.delegatecall(data);
        return verifyCallResult(success, returndata, errorMessage);
    }

       
                                                                                                                  
                                            
      
                              
       
    function verifyCallResult(
        bool success,
        bytes memory returndata,
        string memory errorMessage
    ) internal pure returns (bytes memory) {
        if (success) {
            return returndata;
        } else {
                                                                 
            if (returndata.length > 0) {
                                                                                           

                assembly {
                    let returndata_size := mload(returndata)
                    revert(add(32, returndata), returndata_size)
                }
            } else {
                revert(errorMessage);
            }
        }
    }
}

   
                                                                          
                                                  
   
interface IERC721Metadata is IERC721 {
       
                                              
       
    function name() external view returns (string memory);

       
                                                
       
    function symbol() external view returns (string memory);

       
                                                                              
       
    function tokenURI(uint256 tokenId) external view returns (string memory);
}

   
                                         
                                                                      
                               
   
interface IERC721Receiver {
       
                                                                                                                
                                                          
      
                                                                          
                                                                                                                          
      
                                                                                         
       
    function onERC721Received(
        address operator,
        address from,
        uint256 tokenId,
        bytes calldata data
    ) external returns (bytes4);
}

   
                                                                             
                                                  
   
interface IERC721Enumerable is IERC721 {
       
                                                                      
       
    function totalSupply() external view returns (uint256);

       
                                                                                     
                                                                         
       
    function tokenOfOwnerByIndex(address owner, uint256 index) external view returns (uint256 tokenId);

       
                                                                                           
                                                            
       
    function tokenByIndex(uint256 index) external view returns (uint256);
}

   
                          
                                  
                                             
                                    
                                    
                                    
                                                 
   
                                                                                                               
                                                                                                       
                      
   
contract ERC721 is Context, ERC165, IERC721, IERC721Metadata {
    using Address for address;
    using Strings for uint256;

                 
    string private _name;

                   
    string private _symbol;

                                             
    mapping(uint256 => address) private _owners;

                                           
    mapping(address => uint256) private _balances;

                                                
    mapping(uint256 => address) private _tokenApprovals;

                                               
    mapping(address => mapping(address => bool)) private _operatorApprovals;

       
                                                                                                
       
    constructor(string memory name_, string memory symbol_) {
        _name = name_;
        _symbol = symbol_;
    }

       
                                            
       
    function supportsInterface(bytes4 interfaceId) public view virtual override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IERC721).interfaceId ||
            interfaceId == type(IERC721Metadata).interfaceId ||
            super.supportsInterface(interfaceId);
    }

       
                                    
       
    function balanceOf(address owner) public view virtual override returns (uint256) {
        require(owner != address(0), "ERC721: balance query for the zero address");
        return _balances[owner];
    }

       
                                  
       
    function ownerOf(uint256 tokenId) public view virtual override returns (address) {
        address owner = _owners[tokenId];
        require(owner != address(0), "ERC721: owner query for nonexistent token");
        return owner;
    }

       
                                       
       
    function name() public view virtual override returns (string memory) {
        return _name;
    }

       
                                         
       
    function symbol() public view virtual override returns (string memory) {
        return _symbol;
    }

       
                                           
       
    function tokenURI(uint256 tokenId) public view virtual override returns (string memory) {
        require(_exists(tokenId), "ERC721Metadata: URI query for nonexistent token");

        string memory baseURI = _baseURI();
        return bytes(baseURI).length > 0 ? string(abi.encodePacked(baseURI, tokenId.toString())) : "";
    }

       
                                                                                 
                                                                                
                                                       
       
    function _baseURI() internal view virtual returns (string memory) {
        return "";
    }

       
                                  
       
    function approve(address to, uint256 tokenId) public virtual override {
        address owner = ERC721.ownerOf(tokenId);
        require(to != owner, "ERC721: approval to current owner");

        require(
            _msgSender() == owner || isApprovedForAll(owner, _msgSender()),
            "ERC721: approve caller is not owner nor approved for all"
        );

        _approve(to, tokenId);
    }

       
                                      
       
    function getApproved(uint256 tokenId) public view virtual override returns (address) {
        require(_exists(tokenId), "ERC721: approved query for nonexistent token");

        return _tokenApprovals[tokenId];
    }

       
                                            
       
    function setApprovalForAll(address operator, bool approved) public virtual override {
        require(operator != _msgSender(), "ERC721: approve to caller");

        _operatorApprovals[_msgSender()][operator] = approved;
        emit ApprovalForAll(_msgSender(), operator, approved);
    }

       
                                           
       
    function isApprovedForAll(address owner, address operator) public view virtual override returns (bool) {
        return _operatorApprovals[owner][operator];
    }

       
                                       
       
    function transferFrom(
        address from,
        address to,
        uint256 tokenId
    ) public virtual override {
                                                   
        require(_isApprovedOrOwner(_msgSender(), tokenId), "ERC721: transfer caller is not owner nor approved");

        _transfer(from, to, tokenId);
    }

       
                                           
       
    function safeTransferFrom(
        address from,
        address to,
        uint256 tokenId
    ) public virtual override {
        safeTransferFrom(from, to, tokenId, "");
    }

       
                                           
       
    function safeTransferFrom(
        address from,
        address to,
        uint256 tokenId,
        bytes memory _data
    ) public virtual override {
        require(_isApprovedOrOwner(_msgSender(), tokenId), "ERC721: transfer caller is not owner nor approved");
        _safeTransfer(from, to, tokenId, _data);
    }

       
                                                                                                         
                                                                                    
      
                                                                                             
      
                                                                                          
                                                                                           
      
                    
      
                                           
                                         
                                                           
                                                                                                                                        
      
                                
       
    function _safeTransfer(
        address from,
        address to,
        uint256 tokenId,
        bytes memory _data
    ) internal virtual {
        _transfer(from, to, tokenId);
        require(_checkOnERC721Received(from, to, tokenId, _data), "ERC721: transfer to non ERC721Receiver implementer");
    }

       
                                             
      
                                                                                                      
      
                                                            
                                                        
       
    function _exists(uint256 tokenId) internal view virtual returns (bool) {
        return _owners[tokenId] != address(0);
    }

       
                                                                     
      
                    
      
                              
       
    function _isApprovedOrOwner(address spender, uint256 tokenId) internal view virtual returns (bool) {
        require(_exists(tokenId), "ERC721: operator query for nonexistent token");
        address owner = ERC721.ownerOf(tokenId);
        return (spender == owner || getApproved(tokenId) == spender || isApprovedForAll(owner, spender));
    }

       
                                                            
      
                    
      
                                  
                                                                                                                                        
      
                                
       
    function _safeMint(address to, uint256 tokenId) internal virtual {
        _safeMint(to, tokenId, "");
    }

       
                                                                                                                       
                                                                              
       
    function _safeMint(
        address to,
        uint256 tokenId,
        bytes memory _data
    ) internal virtual {
        _mint(to, tokenId);
        require(
            _checkOnERC721Received(address(0), to, tokenId, _data),
            "ERC721: transfer to non ERC721Receiver implementer"
        );
    }

       
                                                     
      
                                                                                      
      
                    
      
                                  
                                         
      
                                
       
    function _mint(address to, uint256 tokenId) internal virtual {
        require(to != address(0), "ERC721: mint to the zero address");
        require(!_exists(tokenId), "ERC721: token already minted");

        _beforeTokenTransfer(address(0), to, tokenId);

        _balances[to] += 1;
        _owners[tokenId] = to;

        emit Transfer(address(0), to, tokenId);
    }

       
                               
                                                        
      
                    
      
                              
      
                                
       
    function _burn(uint256 tokenId) internal virtual {
        address owner = ERC721.ownerOf(tokenId);

        _beforeTokenTransfer(owner, address(0), tokenId);

                          
        _approve(address(0), tokenId);

        _balances[owner] -= 1;
        delete _owners[tokenId];

        emit Transfer(owner, address(0), tokenId);
    }

       
                                                    
                                                                                 
      
                    
      
                                         
                                                 
      
                                
       
    function _transfer(
        address from,
        address to,
        uint256 tokenId
    ) internal virtual {
        require(ERC721.ownerOf(tokenId) == from, "ERC721: transfer of token that is not own");
        require(to != address(0), "ERC721: transfer to the zero address");

        _beforeTokenTransfer(from, to, tokenId);

                                                  
        _approve(address(0), tokenId);

        _balances[from] -= 1;
        _balances[to] += 1;
        _owners[tokenId] = to;

        emit Transfer(from, to, tokenId);
    }

       
                                                
      
                                
       
    function _approve(address to, uint256 tokenId) internal virtual {
        _tokenApprovals[tokenId] = to;
        emit Approval(ERC721.ownerOf(tokenId), to, tokenId);
    }

       
                                                                                               
                                                                        
      
                                                                                
                                                            
                                                               
                                                                   
                                                                                
       
    function _checkOnERC721Received(
        address from,
        address to,
        uint256 tokenId,
        bytes memory _data
    ) private returns (bool) {
        if (to.isContract()) {
            try IERC721Receiver(to).onERC721Received(_msgSender(), from, tokenId, _data) returns (bytes4 retval) {
                return retval == IERC721Receiver.onERC721Received.selector;
            } catch (bytes memory reason) {
                if (reason.length == 0) {
                    revert("ERC721: transfer to non ERC721Receiver implementer");
                } else {
                    assembly {
                        revert(add(32, reason), mload(reason))
                    }
                }
            }
        } else {
            return true;
        }
    }

       
                                                                                
                   
      
                          
      
                                                                             
                           
                                                                
                                                                
                                             
      
                                                                                                      
       
    function _beforeTokenTransfer(
        address from,
        address to,
        uint256 tokenId
    ) internal virtual {}
}

abstract contract Auth {
    address internal owner;
    mapping(address => bool) internal authorizations;

    constructor(address _owner) {
        owner = _owner;
        authorizations[_owner] = true;
    }

       
                                                               
       
    modifier onlyOwner() {
        require(isOwner(msg.sender), "!OWNER");
        _;
    }

       
                                                           
       
    modifier authorized() {
        require(isAuthorized(msg.sender), "!AUTHORIZED");
        _;
    }

       
                                    
       
    function authorize(address adr) public onlyOwner {
        authorizations[adr] = true;
    }

       
                                                
       
    function unauthorize(address adr) public onlyOwner {
        authorizations[adr] = false;
    }

       
                                
       
    function isOwner(address account) public view returns (bool) {
        return account == owner;
    }

       
                                           
       
    function isAuthorized(address adr) public view returns (bool) {
        return authorizations[adr];
    }

       
                                                                                           
       
    function transferOwnership(address payable adr) public onlyOwner {
        owner = adr;
        authorizations[adr] = true;
        emit OwnershipTransferred(adr);
    }

    event OwnershipTransferred(address owner);
}

   
          
                                                                           
                                                                
   
                                                       
  
                                                                                
                                      
   
library SafeMath {
       
                                                                                 
      
                              
       
    function tryAdd(uint256 a, uint256 b) internal pure returns (bool, uint256) {
                      
            uint256 c = a + b;
            if (c < a) return (false, 0);
            return (true, c);
            
    }

       
                                                                                     
      
                              
       
    function trySub(uint256 a, uint256 b) internal pure returns (bool, uint256) {
                      
            if (b > a) return (false, 0);
            return (true, a - b);
            
    }

       
                                                                                       
      
                              
       
    function tryMul(uint256 a, uint256 b) internal pure returns (bool, uint256) {
                      
                                                                                           
                                                     
                                                                                   
            if (a == 0) return (true, 0);
            uint256 c = a * b;
            if (c / a != b) return (false, 0);
            return (true, c);
            
    }

       
                                                                                        
      
                              
       
    function tryDiv(uint256 a, uint256 b) internal pure returns (bool, uint256) {
                      
            if (b == 0) return (false, 0);
            return (true, a / b);
            
    }

       
                                                                                                  
      
                              
       
    function tryMod(uint256 a, uint256 b) internal pure returns (bool, uint256) {
                      
            if (b == 0) return (false, 0);
            return (true, a % b);
            
    }

       
                                                                       
                
      
                                              
      
                    
      
                                  
       
    function add(uint256 a, uint256 b) internal pure returns (uint256) {
        return a + b;
    }

       
                                                                          
                                              
      
                                              
      
                    
      
                                     
       
    function sub(uint256 a, uint256 b) internal pure returns (uint256) {
        return a - b;
    }

       
                                                                             
                
      
                                              
      
                    
      
                                        
       
    function mul(uint256 a, uint256 b) internal pure returns (uint256) {
        return a * b;
    }

       
                                                                               
                                                            
      
                                              
      
                    
      
                                    
       
    function div(uint256 a, uint256 b) internal pure returns (uint256) {
        return a / b;
    }

       
                                                                                               
                                       
      
                                                                            
                                                                           
                                                              
      
                    
      
                                    
       
    function mod(uint256 a, uint256 b) internal pure returns (uint256) {
        return a % b;
    }

       
                                                                                              
                                              
      
                                                                                               
                                                                     
      
                                              
      
                    
      
                                     
       
    function sub(
        uint256 a,
        uint256 b,
        string memory errorMessage
    ) internal pure returns (uint256) {
                      
            require(b <= a, errorMessage);
            return a - b;
            
    }

       
                                                                                                   
                                                            
      
                                                                         
                                                                            
                                                                      
      
                    
      
                                    
       
    function div(
        uint256 a,
        uint256 b,
        string memory errorMessage
    ) internal pure returns (uint256) {
                      
            require(b > 0, errorMessage);
            return a / b;
            
    }

       
                                                                                               
                                                           
      
                                                                                               
                                                                     
      
                                                                            
                                                                           
                                                              
      
                    
      
                                    
       
    function mod(
        uint256 a,
        uint256 b,
        string memory errorMessage
    ) internal pure returns (uint256) {
                      
            require(b > 0, errorMessage);
            return a % b;
            
    }
}

   
                                                                                      
                                                                                            
           
   
abstract contract ERC721Enumerable is ERC721, IERC721Enumerable {
                                                    
    mapping(address => mapping(uint256 => uint256)) private _ownedTokens;

                                                              
    mapping(uint256 => uint256) private _ownedTokensIndex;

                                                     
    uint256[] private _allTokens;

                                                               
    mapping(uint256 => uint256) private _allTokensIndex;

       
                                            
       
    function supportsInterface(bytes4 interfaceId) public view virtual override(IERC165, ERC721) returns (bool) {
        return interfaceId == type(IERC721Enumerable).interfaceId || super.supportsInterface(interfaceId);
    }

       
                                                        
       
    function tokenOfOwnerByIndex(address owner, uint256 index) public view virtual override returns (uint256) {
        require(index < ERC721.balanceOf(owner), "ERC721Enumerable: owner index out of bounds");
        return _ownedTokens[owner][index];
    }

       
                                                
       
    function totalSupply() public view virtual override returns (uint256) {
        return _allTokens.length;
    }

       
                                                 
       
    function tokenByIndex(uint256 index) public view virtual override returns (uint256) {
        require(index < ERC721Enumerable.totalSupply(), "ERC721Enumerable: global index out of bounds");
        return _allTokens[index];
    }

       
                                                                                
                   
      
                          
      
                                                                             
                           
                                                                
                                                                
                                           
                                         
      
                                                                                                      
       
    function _beforeTokenTransfer(
        address from,
        address to,
        uint256 tokenId
    ) internal virtual override {
        super._beforeTokenTransfer(from, to, tokenId);

        if (from == address(0)) {
            _addTokenToAllTokensEnumeration(tokenId);
        } else if (from != to) {
            _removeTokenFromOwnerEnumeration(from, tokenId);
        }
        if (to == address(0)) {
            _removeTokenFromAllTokensEnumeration(tokenId);
        } else if (to != from) {
            _addTokenToOwnerEnumeration(to, tokenId);
        }
    }

       
                                                                                                   
                                                                         
                                                                                                 
       
    function _addTokenToOwnerEnumeration(address to, uint256 tokenId) private {
        uint256 length = ERC721.balanceOf(to);
        _ownedTokens[to][length] = tokenId;
        _ownedTokensIndex[tokenId] = length;
    }

       
                                                                                               
                                                                            
       
    function _addTokenToAllTokensEnumeration(uint256 tokenId) private {
        _allTokensIndex[tokenId] = _allTokens.length;
        _allTokens.push(tokenId);
    }

       
                                                                                                                  
                                                                                                                     
                                                                                            
                                                                                     
                                                                                
                                                                                                     
       
    function _removeTokenFromOwnerEnumeration(address from, uint256 tokenId) private {
                                                                                                                    
                                                    

        uint256 lastTokenIndex = ERC721.balanceOf(from) - 1;
        uint256 tokenIndex = _ownedTokensIndex[tokenId];

                                                                                        
        if (tokenIndex != lastTokenIndex) {
            uint256 lastTokenId = _ownedTokens[from][lastTokenIndex];

            _ownedTokens[from][tokenIndex] = lastTokenId;                                                          
            _ownedTokensIndex[lastTokenId] = tokenIndex;                                  
        }

                                                                           
        delete _ownedTokensIndex[tokenId];
        delete _ownedTokens[from][lastTokenIndex];
    }

       
                                                                                                    
                                                                                   
                                                                                
       
    function _removeTokenFromAllTokensEnumeration(uint256 tokenId) private {
                                                                                                                 
                                                    

        uint256 lastTokenIndex = _allTokens.length - 1;
        uint256 tokenIndex = _allTokensIndex[tokenId];

                                                                                                                       
                                                                                                                      
                                                                       
        uint256 lastTokenId = _allTokens[lastTokenIndex];

        _allTokens[tokenIndex] = lastTokenId;                                                          
        _allTokensIndex[lastTokenId] = tokenIndex;                                  

                                                                           
        delete _allTokensIndex[tokenId];
        _allTokens.pop();
    }
}

contract Pokerlook is ERC721Enumerable, Auth {
    using SafeMath for uint256;

    string baseTokenURI;
    bool public isPublic = false;
    bool public isPrivate = true;

    uint256 public maxSupply = 5000;
    uint256 public privateSupply = 0;
    uint256 public privatePrice = 0.15 ether;
    uint256 public publicPrice = 0.1 ether;
    address adminWallet = 0x11a7070D70fF0aDDFf7A641f074DBf76075Bcb32;
    address devWallet = 0x11a7070D70fF0aDDFf7A641f074DBf76075Bcb32;
    uint256 devFee = 100;       
    uint256 public maxMintNumber = 20;
    uint256[5000] private _availableTokens;
    uint256 private _numAvailableTokens = 5000;

    struct User {
        bool referred;
        address referred_by;
        uint256 earnings_1;
        uint256 earnings_2;
        uint256 earnings_3;
    }
    struct Referral_levels {
        uint256 level_1;
        uint256 level_2;
        uint256 level_3;
    }
    uint256[3] referral_fees = [100, 50, 25];                         
    mapping(address => Referral_levels) public refer_info;
    mapping(address => User) public user_info;

    event TokenMint(address indexed to, uint256 tokenId);
    event SetPrice(uint256 _value);
    event MaxMintNumber(uint256 _value);
    event ChangePublic(bool _value);
    event ChangePrivate(bool _value);
    event SetPrivatePrice(uint256 _value);
    event ChangePrivateSupply(uint256 _value);

    constructor() ERC721("Pokerlook ORIGIN", "PKLA") payable Auth(msg.sender) { }

    function changePublic() external authorized {
        isPublic = !isPublic;
        emit ChangePublic(isPublic);
    }

    function setPublicPrice(uint256 _publicPrice) external authorized {
        publicPrice = _publicPrice;
        emit SetPrice(_publicPrice);
    }

    function setMaxMintNumber(uint256 _maxMintNumber) external authorized {
        require(_maxMintNumber <= 200, "Too many tokens for one mint!");
        maxMintNumber = _maxMintNumber;
        emit MaxMintNumber(maxMintNumber);
    }

    function setPrivateSupply(uint256 _privateSupply) external authorized {
        require(_privateSupply > totalSupply(), "Private supply should be more than current supply");
        privateSupply = _privateSupply;
        emit ChangePrivateSupply(privateSupply);
    }

    function changePrivate() external authorized {
        isPrivate = !isPrivate;
        emit ChangePrivate(isPrivate);
    }

    function setPrivatePrice(uint256 _privatePrice) external authorized {
        privatePrice = _privatePrice;
        emit SetPrivatePrice(privatePrice);
    }

    function setBaseTokenURI(string memory _baseTokenURI) external authorized {
        baseTokenURI = _baseTokenURI;
    }

    function tokenURI(uint256 _tokenId) override public view returns (string memory) {
        string memory _tokenURI = Strings.toString(_tokenId);
        return string(abi.encodePacked(baseTokenURI, _tokenURI, ".json"));
    }

    function mint(uint256 _number, address ref_addr) public payable {
        require(_number <= maxMintNumber, "Too many tokens to mint at once.");
        if (isPrivate) {
            require(privateSupply > totalSupply(), "Private sale is sold!");
            require(msg.value >= privatePrice.mul(_number), "Amount is not enough!");
            if (_number.add(totalSupply()) > privateSupply) {
                _number = privateSupply.sub(totalSupply());
                isPrivate = false;
                emit ChangePrivate(false);
            }
        } else {
            require(isPublic, "Minting is paused!");
            require(msg.value >= publicPrice.mul(_number), "Amount is not enough!");
        }
        require(_number.add(totalSupply()) <= maxSupply, "No tokens available for minting!");
        referee(ref_addr);
        uint256 devAmount = msg.value.mul(devFee).div(1000);
        (bool dev, ) = payable(devWallet).call{value: devAmount}("");
        require(dev);
        uint256 amount = refereeFee(msg.sender, msg.value);
        uint256 adminAmount = amount.sub(devAmount);
        (bool admin, ) = payable(adminWallet).call{value: adminAmount}("");
        require(admin);
        for (uint256 i = 1; i <= _number; i++) {
            uint256 _mintIndex = useRandomAvailableToken(_number, i);
            _safeMint(msg.sender, _mintIndex);
            emit TokenMint(_msgSender(), _mintIndex);
        }
    }

    function useRandomAvailableToken(uint256 _numToFetch, uint256 _i) internal returns (uint256) {
        uint256 randomNum = uint256(
            keccak256(
                abi.encode(
                    msg.sender,
                    tx.gasprice,
                    block.number,
                    block.timestamp,
                    blockhash(block.number - 1),
                    _numToFetch,
                    _i
                )
            )
        );
        uint256 randomIndex = (randomNum % _numAvailableTokens);
        return useAvailableTokenAtIndex(randomIndex);
    }
    
    function useAvailableTokenAtIndex(uint256 indexToUse) internal returns (uint256) {
        uint256 valAtIndex = _availableTokens[indexToUse];
        uint256 result;
        if (valAtIndex == 0) {
            result = indexToUse;
        } else {
            result = valAtIndex;
        }
        uint256 lastIndex = _numAvailableTokens - 1;
        if (indexToUse != lastIndex) {
            uint256 lastValInArray = _availableTokens[lastIndex];
            if (lastValInArray == 0) {
               if (lastIndex == 0) {
                    _availableTokens[indexToUse] = maxSupply;
                } else {
                    _availableTokens[indexToUse] = lastIndex;
                }
            } else {
                _availableTokens[indexToUse] = lastValInArray;
            }
        }
        _numAvailableTokens--;
        return result;
    }

    function updateAdminWallet(address _adminWallet) external onlyOwner {
        adminWallet = _adminWallet;
    }

    function updateDevWallet(address _devWallet) external {
        require(msg.sender == devWallet, "You are not a dev.");
        devWallet = _devWallet;
    }

    function setReferralFees(uint256 level1_fee, uint256 level2_fee, uint256 level3_fee) external authorized {
        require(level1_fee + level2_fee + level3_fee < 500, "Too big fee for referrals!");
        referral_fees[0] = level1_fee;
        referral_fees[1] = level2_fee;
        referral_fees[2] = level3_fee;
    }

    function referee(address ref_add) internal {
        if (user_info[msg.sender].referred == false && ref_add != msg.sender && ref_add != address(0)) {
            user_info[msg.sender].referred_by = ref_add;
            user_info[msg.sender].referred = true;

            address level1 = user_info[msg.sender].referred_by;
            address level2 = user_info[level1].referred_by;
            address level3 = user_info[level2].referred_by;

            if ((level1 != msg.sender) && (level1 != address(0))) {
                refer_info[level1].level_1 += 1;
            }
            if ((level2 != msg.sender) && (level2 != address(0))) {
                refer_info[level2].level_2 += 1;
            }
            if ((level3 != msg.sender) && (level3 != address(0))) {
                refer_info[level3].level_3 += 1;
            }
        }
    }

    function refereeFee(address account, uint256 amount) internal returns(uint256) {
        if (user_info[account].referred) {
            address level1 = user_info[account].referred_by;
            address level2 = user_info[level1].referred_by;
            address level3 = user_info[level2].referred_by;
            uint256 amount1  = amount.mul(referral_fees[0]).div(1000);
            uint256 amount2  = amount.mul(referral_fees[1]).div(1000);
            uint256 amount3  = amount.mul(referral_fees[2]).div(1000);
            if ((level1 != account) && (level1 != address(0))) {
                (bool state1, ) = payable(level1).call{value: amount1}("");
                require(state1);
                amount = amount.sub(amount1);
                user_info[level1].earnings_1 = user_info[level1].earnings_1.add(amount1);
            }
            if ((level2 != account) && (level2 != address(0))) {
                (bool state2, ) = payable(level2).call{value: amount2}("");
                require(state2);
                amount = amount.sub(amount2);
                user_info[level2].earnings_2 = user_info[level2].earnings_2.add(amount2);
            }
            if ((level3 != account) && (level3 != address(0))) {
                (bool state3, ) = payable(level3).call{value: amount3}("");
                require(state3);
                amount = amount.sub(amount3);
                user_info[level3].earnings_3 = user_info[level3].earnings_3.add(amount3);
            }
        }
        return amount;
    }
}